// Banco local: arquivo SQLite (usa o SQLite embutido do Node 22.5+).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function createSqliteDb(file) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const norm = v => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);
  const api = {
    async all(sql, args = []) { return db.prepare(sql).all(...args.map(norm)); },
    async get(sql, args = []) { return db.prepare(sql).get(...args.map(norm)) || null; },
    async run(sql, args = []) {
      const r = db.prepare(sql).run(...args.map(norm));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    // transações em sequência (uma por vez) para não misturar comandos
    _fila: Promise.resolve(),
    tx(fn) {
      const exec = async () => {
        db.exec('BEGIN');
        try { const r = await fn(api); db.exec('COMMIT'); return r; }
        catch (e) { db.exec('ROLLBACK'); throw e; }
      };
      const p = api._fila.then(exec, exec);
      api._fila = p.catch(() => {});
      return p;
    }
  };
  return api;
}

module.exports = { createSqliteDb };
