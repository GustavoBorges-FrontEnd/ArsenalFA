// Copia todos os dados do banco local (data/arsenal.db) para o Turso.
// Uso:  1) coloque TURSO_DATABASE_URL e TURSO_AUTH_TOKEN no arquivo .env
//       2) npm run migrar
// Pode rodar mais de uma vez: registros com o mesmo id são substituídos.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
for (const linha of (fs.existsSync(path.join(raiz, '.env')) ? fs.readFileSync(path.join(raiz, '.env'), 'utf8') : '').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(linha);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
const { createSqliteDb } = require('../lib/db-sqlite');
const { createTursoDb } = require('../lib/db-turso');
const { SCHEMA } = require('../lib/core');

const ORDEM = ['usuarios', 'configuracoes', 'jogadores', 'presencas', 'lancamentos', 'pagamentos', 'treinos'];

(async () => {
  const arquivo = process.env.DB_FILE || path.join(raiz, 'data', 'arsenal.db');
  if (!fs.existsSync(arquivo)) { console.error('Banco local não encontrado em', arquivo); process.exit(1); }
  if (!process.env.TURSO_DATABASE_URL) { console.error('Defina TURSO_DATABASE_URL e TURSO_AUTH_TOKEN no .env'); process.exit(1); }
  const origem = createSqliteDb(arquivo);
  const destino = createTursoDb(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN);

  for (const sql of SCHEMA) await destino.run(sql);
  const cols = (await destino.all('PRAGMA table_info(jogadores)')).map(c => c.name);
  for (const c of ['ultimo_aviso', 'ultimo_aviso_status']) if (!cols.includes(c)) await destino.run(`ALTER TABLE jogadores ADD COLUMN ${c} TEXT`);

  for (const tabela of ORDEM) {
    const linhas = await origem.all(`SELECT * FROM ${tabela}`);
    if (!linhas.length) { console.log(`${tabela}: vazio`); continue; }
    const nomes = Object.keys(linhas[0]);
    const sql = `INSERT OR REPLACE INTO ${tabela} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`;
    await destino.tx(async t => { for (const l of linhas) await t.run(sql, nomes.map(n => l[n])); });
    console.log(`${tabela}: ${linhas.length} registro(s) copiado(s)`);
  }
  console.log('\nPronto! Os dados estão no Turso.');
})().catch(e => { console.error('Erro na migração:', e.message); process.exit(1); });
