// Arsenal — servidor local (para rodar no seu computador ou numa VPS).
// Na Vercel quem responde é api/index.js; a lógica é a mesma (lib/core.js).
//
// Banco usado:
//   - se TURSO_DATABASE_URL e TURSO_AUTH_TOKEN estiverem definidas → Turso (nuvem)
//   - senão → arquivo SQLite local em ./data/arsenal.db
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./lib/core');

carregarEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');

let db, nomeBanco;
if (process.env.TURSO_DATABASE_URL) {
  db = require('./lib/db-turso').createTursoDb(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN);
  nomeBanco = 'Turso (nuvem)';
} else {
  const arquivo = process.env.DB_FILE || path.join(__dirname, 'data', 'arsenal.db');
  db = require('./lib/db-sqlite').createSqliteDb(arquivo);
  nomeBanco = 'SQLite local (' + path.relative(__dirname, arquivo) + ')';
}
const app = createApp(db, {
  adminUser: process.env.ADMIN_USER, adminPass: process.env.ADMIN_PASS, escolaWhatsapp: process.env.ESCOLA_WHATSAPP
});

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };
function estatico(req, res) {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let arq = path.normalize(path.join(PUBLIC, url === '/' ? 'index.html' : url));
  if (!arq.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(arq) || fs.statSync(arq).isDirectory()) arq = path.join(PUBLIC, 'index.html');
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream' });
  fs.createReadStream(arq).pipe(res);
}
function lerCorpo(req) {
  return new Promise((ok, falha) => {
    let tam = 0; const partes = [];
    req.on('data', c => { tam += c.length; if (tam > 1e6) { falha(Object.assign(new Error('Requisição grande demais'), { status: 413 })); req.destroy(); } else partes.push(c); });
    req.on('end', () => { if (!partes.length) return ok({}); try { ok(JSON.parse(Buffer.concat(partes))); } catch { falha(Object.assign(new Error('JSON inválido'), { status: 400 })); } });
    req.on('error', falha);
  });
}

const servidor = http.createServer(async (req, res) => {
  const caminho = new URL(req.url, 'http://x').pathname;
  if (!caminho.startsWith('/api/')) return estatico(req, res);
  let status = 200, body;
  try {
    const corpo = ['POST', 'PUT'].includes(req.method) ? await lerCorpo(req) : {};
    ({ status, body } = await app.handle({ method: req.method, path: caminho, headers: req.headers, body: corpo, ip: req.socket.remoteAddress }));
  } catch (e) { status = e.status || 500; body = { erro: e.message }; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
});

// lê um arquivo .env simples (CHAVE=valor), se existir
function carregarEnv(arquivo) {
  if (!fs.existsSync(arquivo)) return;
  for (const linha of fs.readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(linha);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

if (require.main === module) {
  app.preparar()
    .then(() => servidor.listen(PORT, () => console.log(`Arsenal rodando em http://localhost:${PORT}  ·  banco: ${nomeBanco}`)))
    .catch(e => { console.error('Não foi possível conectar ao banco:', e.message); process.exit(1); });
}
module.exports = servidor;
