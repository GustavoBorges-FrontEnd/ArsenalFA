// Arsenal — regras do sistema (rotas, login, pagamentos...).
// Não depende de qual banco está sendo usado: recebe um "db" com
// all / get / run / tx  (ver lib/db-sqlite.js e lib/db-turso.js).
'use strict';
const crypto = require('node:crypto');

const TOKEN_DIAS = 30;
const CATEGORIAS = ['Sub-11', 'Sub-13', 'Sub-15', 'Sub-17', 'Adulto'];
const STATUS_PAG = ['pago', 'pendente', 'atrasado'];
const ESCOLA_NOME = 'Arsenal Futebol Academy';

/* ---------- estrutura do banco ---------- */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL, criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS sessoes_login (
    token_hash TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    expira_em INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jogadores (
    id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nome TEXT NOT NULL, categoria TEXT NOT NULL, posicao TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Ativo', responsavel TEXT NOT NULL DEFAULT '', telefone TEXT NOT NULL DEFAULT '',
    mensalidade REAL NOT NULL DEFAULT 0, vencimento TEXT, status_pagamento TEXT NOT NULL DEFAULT 'pendente',
    ev_passe INTEGER NOT NULL DEFAULT 50, ev_finalizacao INTEGER NOT NULL DEFAULT 50, ev_agilidade INTEGER NOT NULL DEFAULT 50,
    ultimo_aviso TEXT, ultimo_aviso_status TEXT, criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS presencas (
    jogador_id INTEGER NOT NULL REFERENCES jogadores(id) ON DELETE CASCADE,
    data TEXT NOT NULL, presente INTEGER NOT NULL, PRIMARY KEY (jogador_id, data))`,
  `CREATE TABLE IF NOT EXISTS lancamentos (
    id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL CHECK (tipo IN ('r','d')), descricao TEXT NOT NULL, valor REAL NOT NULL, data TEXT NOT NULL,
    jogador_id INTEGER REFERENCES jogadores(id) ON DELETE SET NULL, criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS pagamentos (
    id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    jogador_id INTEGER NOT NULL REFERENCES jogadores(id) ON DELETE CASCADE,
    valor REAL NOT NULL, vencimento TEXT, pago_em TEXT NOT NULL,
    lancamento_id INTEGER REFERENCES lancamentos(id) ON DELETE SET NULL)`,
  `CREATE TABLE IF NOT EXISTS treinos (
    id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    titulo TEXT NOT NULL, categoria TEXT NOT NULL, data TEXT NOT NULL, hora TEXT NOT NULL,
    duracao INTEGER NOT NULL DEFAULT 0, exercicios TEXT NOT NULL DEFAULT '[]', criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS configuracoes (
    usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
    escola_nome TEXT NOT NULL DEFAULT '${ESCOLA_NOME}', resp_nome TEXT NOT NULL DEFAULT '',
    resp_whatsapp TEXT NOT NULL DEFAULT '', pix TEXT NOT NULL DEFAULT '',
    msg_pago TEXT NOT NULL DEFAULT '', msg_pendente TEXT NOT NULL DEFAULT '', msg_atrasado TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS ix_jog_usuario ON jogadores(usuario_id)`,
  `CREATE INDEX IF NOT EXISTS ix_lanc_usuario ON lancamentos(usuario_id)`,
  `CREATE INDEX IF NOT EXISTS ix_trein_usuario ON treinos(usuario_id)`
];

/* ---------- utilidades ---------- */
class HttpErr extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // horário de Brasília
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const isData = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isHora = s => typeof s === 'string' && /^\d{2}:\d{2}$/.test(s);
const txt = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const num = v => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new HttpErr(400, 'Valor inválido'); return Math.round(n * 100) / 100; };
const scrypt = (senha, salt) => new Promise((ok, falha) => crypto.scrypt(senha, salt, 64, (e, k) => e ? falha(e) : ok(k)));
async function hashSenha(senha) { const salt = crypto.randomBytes(16).toString('hex'); return `${salt}:${(await scrypt(senha, salt)).toString('hex')}`; }
async function confereSenha(senha, guardado) {
  const [salt, h] = String(guardado).split(':');
  if (!salt || !h) return false;
  return crypto.timingSafeEqual(await scrypt(senha, salt), Buffer.from(h, 'hex'));
}

function createApp(db, opts = {}) {
  const ADMIN_USER = opts.adminUser || 'ArsenalFA';
  const ADMIN_PASS = opts.adminPass;                 // definida por variável de ambiente
  const ADMIN_PASS_PADRAO = 'Arsenal2026#';
  const ESCOLA_WHATSAPP = opts.escolaWhatsapp || '21973172004';

  /* ---------- preparação (roda uma vez por instância) ---------- */
  let pronto = null;
  const preparar = () => (pronto ||= (async () => {
    for (const sql of SCHEMA) await db.run(sql);
    const cols = (await db.all(`PRAGMA table_info(jogadores)`)).map(c => c.name);
    if (!cols.includes('ultimo_aviso')) await db.run(`ALTER TABLE jogadores ADD COLUMN ultimo_aviso TEXT`);
    if (!cols.includes('ultimo_aviso_status')) await db.run(`ALTER TABLE jogadores ADD COLUMN ultimo_aviso_status TEXT`);
    // acesso único
    let u = await db.get('SELECT id FROM usuarios WHERE lower(email) = ?', [ADMIN_USER.toLowerCase()]);
    if (!u) {
      await db.run('INSERT OR IGNORE INTO usuarios (nome, email, senha_hash) VALUES (?,?,?)', [ADMIN_USER, ADMIN_USER, await hashSenha(ADMIN_PASS || ADMIN_PASS_PADRAO)]);
      u = await db.get('SELECT id FROM usuarios WHERE lower(email) = ?', [ADMIN_USER.toLowerCase()]);
    } else if (ADMIN_PASS) {
      const atual = await db.get('SELECT senha_hash FROM usuarios WHERE id = ?', [u.id]);
      if (!(await confereSenha(ADMIN_PASS, atual.senha_hash))) {
        await db.run('UPDATE usuarios SET senha_hash = ? WHERE id = ?', [await hashSenha(ADMIN_PASS), u.id]);
        await db.run('DELETE FROM sessoes_login WHERE usuario_id = ?', [u.id]);
      }
    }
    // dados padrão da escolinha (só preenche o que estiver vazio)
    await db.run(`INSERT INTO configuracoes (usuario_id, escola_nome, resp_whatsapp) VALUES (?,?,?)
      ON CONFLICT(usuario_id) DO UPDATE SET
        resp_whatsapp = CASE WHEN resp_whatsapp = '' THEN excluded.resp_whatsapp ELSE resp_whatsapp END,
        escola_nome   = CASE WHEN escola_nome IN ('', 'Escolinha Arsenal') THEN excluded.escola_nome ELSE escola_nome END`,
      [u.id, ESCOLA_NOME, ESCOLA_WHATSAPP]);
    await db.run('DELETE FROM sessoes_login WHERE expira_em < ?', [Date.now()]);
  })().catch(e => { pronto = null; throw e; }));

  /* ---------- login ---------- */
  async function novaSessao(usuarioId) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessoes_login (token_hash, usuario_id, expira_em) VALUES (?,?,?)', [sha(token), usuarioId, Date.now() + TOKEN_DIAS * 864e5]);
    return token;
  }
  async function usuarioDaReq(headers) {
    const m = /^Bearer ([a-f0-9]{64})$/.exec(headers.authorization || '');
    if (!m) throw new HttpErr(401, 'Faça login para continuar');
    const row = await db.get(`SELECT u.id, u.nome, u.email, s.expira_em FROM sessoes_login s
      JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ?`, [sha(m[1])]);
    if (!row || row.expira_em < Date.now()) throw new HttpErr(401, 'Sessão expirada, entre novamente');
    return { id: row.id, nome: row.nome, email: row.email, tokenHash: sha(m[1]) };
  }
  const tentativas = new Map();
  function limitarLogin(ip) {
    const agora = Date.now(); const t = (tentativas.get(ip) || []).filter(x => agora - x < 15 * 60e3);
    if (t.length >= 10) throw new HttpErr(429, 'Muitas tentativas. Aguarde alguns minutos.');
    t.push(agora); tentativas.set(ip, t);
  }

  /* ---------- jogadores e pagamentos ---------- */
  function dadosJogador(b) {
    const d = {
      nome: txt(b.nome, 120), categoria: txt(b.cat), posicao: txt(b.pos, 60), status: txt(b.status) || 'Ativo',
      responsavel: txt(b.resp, 120), telefone: txt(b.tel, 20).replace(/[^\d+]/g, ''),
      mensalidade: num(b.valor ?? 0), vencimento: b.venc || null, status_pagamento: txt(b.pag) || 'pendente'
    };
    if (!d.nome) throw new HttpErr(400, 'Informe o nome do jogador');
    if (!CATEGORIAS.includes(d.categoria)) throw new HttpErr(400, 'Categoria inválida');
    if (!['Ativo', 'Inativo'].includes(d.status)) throw new HttpErr(400, 'Status inválido');
    if (!STATUS_PAG.includes(d.status_pagamento)) throw new HttpErr(400, 'Status de pagamento inválido');
    if (d.vencimento && !isData(d.vencimento)) throw new HttpErr(400, 'Data de vencimento inválida');
    return d;
  }
  async function jogadorDoUsuario(uid, id) {
    const j = await db.get('SELECT * FROM jogadores WHERE id = ? AND usuario_id = ?', [Number(id), uid]);
    if (!j) throw new HttpErr(404, 'Jogador não encontrado');
    return j;
  }
  // marcar como pago gera o pagamento e a receita; desfazer remove os dois
  async function aplicarPagamento(uid, j, novo) {
    if (novo === j.status_pagamento) return;
    await db.tx(async t => {
      if (novo === 'pago') {
        const l = await t.run(`INSERT INTO lancamentos (usuario_id, tipo, descricao, valor, data, jogador_id) VALUES (?,?,?,?,?,?)`,
          [uid, 'r', `Mensalidade · ${j.nome}`, j.mensalidade, hoje(), j.id]);
        await t.run(`INSERT INTO pagamentos (usuario_id, jogador_id, valor, vencimento, pago_em, lancamento_id) VALUES (?,?,?,?,?,?)`,
          [uid, j.id, j.mensalidade, j.vencimento, hoje(), l.lastInsertRowid]);
      } else if (j.status_pagamento === 'pago') {
        const p = await t.get('SELECT id, lancamento_id FROM pagamentos WHERE jogador_id = ? ORDER BY id DESC LIMIT 1', [j.id]);
        if (p) {
          await t.run('DELETE FROM pagamentos WHERE id = ?', [p.id]);
          if (p.lancamento_id) await t.run('DELETE FROM lancamentos WHERE id = ? AND usuario_id = ?', [p.lancamento_id, uid]);
        }
      }
      await t.run('UPDATE jogadores SET status_pagamento = ? WHERE id = ?', [novo, j.id]);
    });
  }

  /* ---------- estado completo ---------- */
  async function estado(uid) {
    await db.run(`UPDATE jogadores SET status_pagamento = 'atrasado'
      WHERE usuario_id = ? AND status_pagamento = 'pendente' AND vencimento IS NOT NULL AND vencimento < ?`, [uid, hoje()]);
    const [jog, pres, lanc, trein, pags, cfg] = await Promise.all([
      db.all('SELECT * FROM jogadores WHERE usuario_id = ? ORDER BY nome', [uid]),
      db.all('SELECT p.* FROM presencas p JOIN jogadores j ON j.id = p.jogador_id WHERE j.usuario_id = ?', [uid]),
      db.all('SELECT id, tipo, descricao AS "desc", valor, data FROM lancamentos WHERE usuario_id = ? ORDER BY data DESC, id DESC', [uid]),
      db.all('SELECT * FROM treinos WHERE usuario_id = ? ORDER BY data, hora', [uid]),
      db.all(`SELECT p.id, p.valor, p.vencimento, p.pago_em, j.nome FROM pagamentos p
              JOIN jogadores j ON j.id = p.jogador_id WHERE p.usuario_id = ? ORDER BY p.id DESC`, [uid]),
      db.get('SELECT * FROM configuracoes WHERE usuario_id = ?', [uid])
    ]);
    const presPor = {};
    for (const p of pres) (presPor[p.jogador_id] ||= {})[p.data] = !!p.presente;
    const { usuario_id, ...config } = cfg || {};
    return {
      players: jog.map(j => ({
        id: j.id, nome: j.nome, cat: j.categoria, pos: j.posicao, status: j.status, resp: j.responsavel, tel: j.telefone,
        valor: j.mensalidade, venc: j.vencimento, pag: j.status_pagamento,
        evo: { passe: j.ev_passe, final: j.ev_finalizacao, agil: j.ev_agilidade }, pres: presPor[j.id] || {},
        ultimo_aviso: j.ultimo_aviso, ultimo_aviso_status: j.ultimo_aviso_status
      })),
      lanc,
      sessions: trein.map(t => ({ id: t.id, t: t.titulo, cat: t.categoria, data: t.data, hora: t.hora, min: t.duracao, itens: JSON.parse(t.exercicios || '[]') })),
      pagamentos: pags,
      config
    };
  }

  /* ---------- rotas ---------- */
  const rotas = [];
  const rota = (metodo, padrao, auth, fn) => rotas.push({ metodo, re: new RegExp('^' + padrao.replace(/:(\w+)/g, '(?<$1>\\d+)') + '$'), auth, fn });

  rota('POST', '/api/auth/login', false, async (b, _u, _p, ctx) => {
    limitarLogin(ctx.ip);
    const usuario = txt(b.usuario ?? b.email, 160).toLowerCase();
    const u = await db.get('SELECT * FROM usuarios WHERE lower(email) = ?', [usuario]);
    if (!u || !(await confereSenha(String(b.senha || ''), u.senha_hash))) throw new HttpErr(401, 'Usuário ou senha incorretos');
    return { token: await novaSessao(u.id), user: { id: u.id, nome: u.nome, email: u.email } };
  });
  rota('POST', '/api/auth/logout', true, async (_b, u) => { await db.run('DELETE FROM sessoes_login WHERE token_hash = ?', [u.tokenHash]); return { ok: true }; });
  rota('GET', '/api/me', true, async (_b, u) => ({ user: { id: u.id, nome: u.nome, email: u.email } }));
  rota('GET', '/api/estado', true, async (_b, u) => estado(u.id));

  rota('POST', '/api/jogadores', true, async (b, u) => {
    const d = dadosJogador(b);
    const r = await db.run(`INSERT INTO jogadores (usuario_id, nome, categoria, posicao, status, responsavel, telefone, mensalidade, vencimento, status_pagamento)
      VALUES (?,?,?,?,?,?,?,?,?, 'pendente')`, [u.id, d.nome, d.categoria, d.posicao, d.status, d.responsavel, d.telefone, d.mensalidade, d.vencimento]);
    const j = await jogadorDoUsuario(u.id, r.lastInsertRowid);
    await aplicarPagamento(u.id, j, d.status_pagamento);
    return { id: j.id };
  });
  rota('PUT', '/api/jogadores/:id', true, async (b, u, p) => {
    const j = await jogadorDoUsuario(u.id, p.id), d = dadosJogador(b);
    await db.run(`UPDATE jogadores SET nome=?, categoria=?, posicao=?, status=?, responsavel=?, telefone=?, mensalidade=?, vencimento=? WHERE id=?`,
      [d.nome, d.categoria, d.posicao, d.status, d.responsavel, d.telefone, d.mensalidade, d.vencimento, j.id]);
    await aplicarPagamento(u.id, await jogadorDoUsuario(u.id, j.id), d.status_pagamento);
    return { ok: true };
  });
  rota('DELETE', '/api/jogadores/:id', true, async (_b, u, p) => {
    const j = await jogadorDoUsuario(u.id, p.id);
    // exclusão em cascata feita aqui para funcionar igual em qualquer banco
    await db.tx(async t => {
      await t.run('DELETE FROM presencas WHERE jogador_id = ?', [j.id]);
      await t.run('DELETE FROM pagamentos WHERE jogador_id = ?', [j.id]);
      await t.run('UPDATE lancamentos SET jogador_id = NULL WHERE jogador_id = ?', [j.id]);
      await t.run('DELETE FROM jogadores WHERE id = ?', [j.id]);
    });
    return { ok: true };
  });
  rota('PUT', '/api/jogadores/:id/presenca', true, async (b, u, p) => {
    const j = await jogadorDoUsuario(u.id, p.id), data = b.data || hoje();
    if (!isData(data)) throw new HttpErr(400, 'Data inválida');
    await db.run(`INSERT INTO presencas (jogador_id, data, presente) VALUES (?,?,?)
      ON CONFLICT(jogador_id, data) DO UPDATE SET presente = excluded.presente`, [j.id, data, b.presente ? 1 : 0]);
    return { ok: true };
  });
  rota('PUT', '/api/jogadores/:id/evolucao', true, async (b, u, p) => {
    const j = await jogadorDoUsuario(u.id, p.id), c = v => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    await db.run('UPDATE jogadores SET ev_passe=?, ev_finalizacao=?, ev_agilidade=? WHERE id=?',
      [c(b.passe ?? j.ev_passe), c(b.final ?? j.ev_finalizacao), c(b.agil ?? j.ev_agilidade), j.id]);
    return { ok: true };
  });
  rota('PUT', '/api/jogadores/:id/pagamento', true, async (b, u, p) => {
    if (!STATUS_PAG.includes(b.status)) throw new HttpErr(400, 'Status de pagamento inválido');
    await aplicarPagamento(u.id, await jogadorDoUsuario(u.id, p.id), b.status);
    return { ok: true };
  });
  rota('PUT', '/api/jogadores/:id/aviso', true, async (b, u, p) => {
    if (!STATUS_PAG.includes(b.status)) throw new HttpErr(400, 'Status inválido');
    const j = await jogadorDoUsuario(u.id, p.id);
    await db.run('UPDATE jogadores SET ultimo_aviso = ?, ultimo_aviso_status = ? WHERE id = ?', [hoje(), b.status, j.id]);
    return { ok: true };
  });

  rota('PUT', '/api/config', true, async (b, u) => {
    const c = {
      escola_nome: txt(b.escola_nome, 100) || ESCOLA_NOME, resp_nome: txt(b.resp_nome, 100),
      resp_whatsapp: txt(b.resp_whatsapp, 20).replace(/\D/g, ''), pix: txt(b.pix, 120),
      msg_pago: txt(b.msg_pago, 1500), msg_pendente: txt(b.msg_pendente, 1500), msg_atrasado: txt(b.msg_atrasado, 1500)
    };
    if (c.resp_whatsapp && c.resp_whatsapp.length < 10) throw new HttpErr(400, 'Informe o WhatsApp com DDD');
    await db.run(`INSERT INTO configuracoes (usuario_id, escola_nome, resp_nome, resp_whatsapp, pix, msg_pago, msg_pendente, msg_atrasado)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(usuario_id) DO UPDATE SET escola_nome=excluded.escola_nome, resp_nome=excluded.resp_nome,
        resp_whatsapp=excluded.resp_whatsapp, pix=excluded.pix, msg_pago=excluded.msg_pago,
        msg_pendente=excluded.msg_pendente, msg_atrasado=excluded.msg_atrasado`,
      [u.id, c.escola_nome, c.resp_nome, c.resp_whatsapp, c.pix, c.msg_pago, c.msg_pendente, c.msg_atrasado]);
    return { ok: true };
  });

  rota('POST', '/api/lancamentos', true, async (b, u) => {
    const tipo = b.tipo, desc = txt(b.desc, 160), valor = num(b.valor), data = b.data;
    if (!['r', 'd'].includes(tipo)) throw new HttpErr(400, 'Tipo inválido');
    if (!desc) throw new HttpErr(400, 'Informe a descrição');
    if (!valor) throw new HttpErr(400, 'Informe um valor maior que zero');
    if (!isData(data)) throw new HttpErr(400, 'Data inválida');
    const r = await db.run('INSERT INTO lancamentos (usuario_id, tipo, descricao, valor, data) VALUES (?,?,?,?,?)', [u.id, tipo, desc, valor, data]);
    return { id: r.lastInsertRowid };
  });
  rota('DELETE', '/api/lancamentos/:id', true, async (_b, u, p) => {
    const l = await db.get('SELECT id FROM lancamentos WHERE id = ? AND usuario_id = ?', [Number(p.id), u.id]);
    if (!l) throw new HttpErr(404, 'Lançamento não encontrado');
    await db.tx(async t => {
      await t.run('UPDATE pagamentos SET lancamento_id = NULL WHERE lancamento_id = ?', [l.id]);
      await t.run('DELETE FROM lancamentos WHERE id = ?', [l.id]);
    });
    return { ok: true };
  });

  rota('POST', '/api/treinos', true, async (b, u) => {
    const titulo = txt(b.t, 160), cat = txt(b.cat), itens = Array.isArray(b.itens) ? b.itens.map(x => txt(x, 40)).slice(0, 60) : [];
    if (!titulo) throw new HttpErr(400, 'Informe o título da sessão');
    if (!CATEGORIAS.includes(cat)) throw new HttpErr(400, 'Categoria inválida');
    if (!isData(b.data) || !isHora(b.hora)) throw new HttpErr(400, 'Data ou horário inválido');
    if (!itens.length) throw new HttpErr(400, 'Adicione pelo menos um exercício');
    const r = await db.run('INSERT INTO treinos (usuario_id, titulo, categoria, data, hora, duracao, exercicios) VALUES (?,?,?,?,?,?,?)',
      [u.id, titulo, cat, b.data, b.hora, Math.max(0, Math.round(Number(b.min) || 0)), JSON.stringify(itens)]);
    return { id: r.lastInsertRowid };
  });
  rota('DELETE', '/api/treinos/:id', true, async (_b, u, p) => {
    const r = await db.run('DELETE FROM treinos WHERE id = ? AND usuario_id = ?', [Number(p.id), u.id]);
    if (!r.changes) throw new HttpErr(404, 'Treino não encontrado');
    return { ok: true };
  });

  /* ---------- ponto de entrada único ---------- */
  // req = { method, path, headers, body, ip }  →  { status, body }
  async function handle(req) {
    try {
      await preparar();
      for (const r of rotas) {
        if (r.metodo !== req.method) continue;
        const m = r.re.exec(req.path); if (!m) continue;
        const usuario = r.auth ? await usuarioDaReq(req.headers || {}) : null;
        return { status: 200, body: await r.fn(req.body || {}, usuario, m.groups || {}, req) };
      }
      throw new HttpErr(404, 'Rota não encontrada');
    } catch (e) {
      if (e instanceof HttpErr) return { status: e.status, body: { erro: e.message } };
      console.error(e);
      if (/^Turso|TURSO_|fetch failed/.test(e.message))
        return { status: 503, body: { erro: 'Não foi possível acessar o banco de dados. Confira TURSO_DATABASE_URL e TURSO_AUTH_TOKEN.' } };
      return { status: 500, body: { erro: 'Erro interno do servidor' } };
    }
  }
  return { handle, preparar };
}

module.exports = { createApp, HttpErr, SCHEMA };
