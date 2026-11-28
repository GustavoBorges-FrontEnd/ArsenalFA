// Arsenal — função da Vercel. Recebe todas as chamadas /api/* (ver vercel.json)
// e usa o banco Turso. A lógica é a mesma do servidor local (lib/core.js).
'use strict';
const { createApp } = require('../lib/core');
const { createTursoDb } = require('../lib/db-turso');

let app = null;
function obterApp() {
  if (!app) {
    app = createApp(createTursoDb(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN), {
      adminUser: process.env.ADMIN_USER, adminPass: process.env.ADMIN_PASS, escolaWhatsapp: process.env.ESCOLA_WHATSAPP
    });
  }
  return app;
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    // caminho original (/api/jogadores/1...) — vem no URL ou no parâmetro do rewrite
    const url = new URL(req.url, 'http://x');
    const extra = url.searchParams.get('__path');
    const caminho = extra != null ? '/api/' + extra.replace(/^\/+/, '') : url.pathname;

    let corpo = {};
    if (['POST', 'PUT'].includes(req.method)) {
      try { corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); }
      catch { res.statusCode = 400; return res.end(JSON.stringify({ erro: 'JSON inválido' })); }
    }
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
    const { status, body } = await obterApp().handle({ method: req.method, path: caminho, headers: req.headers, body: corpo, ip });
    res.statusCode = status;
    res.end(JSON.stringify(body));
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.end(JSON.stringify({ erro: /TURSO|Turso/.test(e.message) ? 'Banco de dados não configurado ou indisponível' : 'Erro interno do servidor' }));
  }
};
