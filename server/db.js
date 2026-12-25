import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('chw','supervisor','admin')),
  phone TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  community TEXT NOT NULL DEFAULT '',
  supervisor_id TEXT REFERENCES users(id),
  pass_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_sync TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  day TEXT,
  rev INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS records_owner_seq ON records(owner_id, seq);
CREATE INDEX IF NOT EXISTS records_owner_type_day ON records(owner_id, type, day);
-- Every replaced version is kept, so an edit can always be traced and undone.
CREATE TABLE IF NOT EXISTS record_history (
  record_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (record_id, rev)
);
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  title TEXT NOT NULL,
  points TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT OR IGNORE INTO meta VALUES ('seq', 0), ('messages', 1);
`;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) { s = db.prepare(sql); cache.set(sql, s); }
    return s;
  };
  const api = {
    get: (sql, ...p) => stmt(sql).get(...p),
    all: (sql, ...p) => stmt(sql).all(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    bump(key) {
      return stmt('UPDATE meta SET value = value + 1 WHERE key = ? RETURNING value').get(key).value;
    },
    audit(userId, action, detail = '') {
      stmt('INSERT INTO audit (at, user_id, action, detail) VALUES (?,?,?,?)').run(new Date().toISOString(), userId, action, detail);
    },
    /** Marks all of a person's records as changed, so devices that may now see them get them. */
    touchOwner(ownerId) {
      for (const r of stmt('SELECT id FROM records WHERE owner_id = ? ORDER BY seq').all(ownerId)) {
        stmt('UPDATE records SET seq = ? WHERE id = ?').run(api.bump('seq'), r.id);
      }
    },
    close: () => db.close(),
  };
  return api;
}
