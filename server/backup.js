// Makes a safe copy of the database while the app is running.
import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = process.argv[2] || 'data/backups';
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = join(dir, `chw-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
const db = new DatabaseSync(process.env.DB_PATH || 'data/chw.db');
db.prepare('VACUUM INTO ?').run(file);
db.close();
chmodSync(file, 0o600);
console.log(`Backup saved: ${file}`);
