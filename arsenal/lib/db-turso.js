// Banco na nuvem: Turso (SQLite gerenciado), acessado pela API HTTP oficial
// (POST /v2/pipeline). Não precisa instalar nenhum pacote — usa fetch do Node.
//
// Variáveis de ambiente:
//   TURSO_DATABASE_URL  ex.: libsql://arsenal-seuusuario.turso.io  (ou https://...)
//   TURSO_AUTH_TOKEN    token criado no painel do Turso
'use strict';

function createTursoDb(url, token) {
  if (!url || !token) throw new Error('Defina TURSO_DATABASE_URL e TURSO_AUTH_TOKEN');
  const base = url.replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '');
  const endpoint = base + '/v2/pipeline';

  const arg = v => {
    if (v === null || v === undefined) return { type: 'null' };
    if (typeof v === 'boolean') v = Number(v);
    if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
    if (typeof v === 'bigint') return { type: 'integer', value: v.toString() };
    return { type: 'text', value: String(v) };
  };
  const valor = c => {
    if (!c || c.type === 'null') return null;
    if (c.type === 'integer') { const n = Number(c.value); return Number.isSafeInteger(n) ? n : c.value; }
    if (c.type === 'float') return Number(c.value);
    if (c.type === 'blob') return Buffer.from(c.base64 || '', 'base64');
    return c.value;
  };
  const linhas = res => (res.rows || []).map(r => Object.fromEntries(res.cols.map((c, i) => [c.name, valor(r[i])])));

  async function pipeline(requests, baton = null) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ baton, requests })
    });
    const texto = await resp.text();
    if (!resp.ok) throw new Error(`Turso HTTP ${resp.status}: ${texto.slice(0, 300)}`);
    const json = JSON.parse(texto);
    for (const r of json.results || []) {
      if (r.type === 'error') throw new Error('Turso: ' + (r.error?.message || JSON.stringify(r.error)));
    }
    return json;
  }

  // executa um comando numa conexão (nova, ou a da transação pelo "baton")
  function conexao() {
    let baton = null;
    const exec = async (sql, args = [], fechar = false) => {
      const reqs = [{ type: 'execute', stmt: { sql, args: args.map(arg) } }];
      if (fechar) reqs.push({ type: 'close' });
      const json = await pipeline(reqs, baton);
      baton = fechar ? null : json.baton;
      return json.results[0].response.result;
    };
    return {
      exec,
      async fechar() { if (baton) { try { await pipeline([{ type: 'close' }], baton); } catch { } baton = null; } }
    };
  }

  const simples = async (sql, args) => conexao().exec(sql, args, true);
  const api = {
    async all(sql, args) { return linhas(await simples(sql, args)); },
    async get(sql, args) { return linhas(await simples(sql, args))[0] || null; },
    async run(sql, args) {
      const r = await simples(sql, args);
      return { changes: Number(r.affected_row_count || 0), lastInsertRowid: r.last_insert_rowid == null ? null : Number(r.last_insert_rowid) };
    },
    // transação: todos os comandos na mesma conexão (mesmo baton)
    async tx(fn) {
      const c = conexao();
      await c.exec('BEGIN');
      const t = {
        async all(sql, args) { return linhas(await c.exec(sql, args)); },
        async get(sql, args) { return linhas(await c.exec(sql, args))[0] || null; },
        async run(sql, args) {
          const r = await c.exec(sql, args);
          return { changes: Number(r.affected_row_count || 0), lastInsertRowid: r.last_insert_rowid == null ? null : Number(r.last_insert_rowid) };
        }
      };
      try { const r = await fn(t); await c.exec('COMMIT', [], true); return r; }
      catch (e) { try { await c.exec('ROLLBACK', [], true); } catch { await c.fechar(); } throw e; }
    }
  };
  return api;
}

module.exports = { createTursoDb };
