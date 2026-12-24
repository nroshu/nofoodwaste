// SQLite on this computer, with the same small interface that worker.js gives Cloudflare's SQLite.
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const seedFile = (name) => new URL(`../seed/${name}.json`, import.meta.url);
/** seed/private.json (never committed) if it exists, otherwise the made-up sample. */
export function loadSeed(name = existsSync(seedFile('private')) ? 'private' : 'sample') {
  return JSON.parse(readFileSync(seedFile(name), 'utf8'));
}

export function nodeDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  return {
    prepare: (sql) => db.prepare(sql),
    exec: (sql) => db.exec(sql),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
