import { openDb } from './db.js';
import { hashPassword, tempPassword } from './auth.js';
import { uuid } from '../public/shared/util.js';

const [username, ...rest] = process.argv.slice(2);
const name = rest.join(' ');
if (!/^[a-z0-9._-]{3,30}$/.test(username || '') || !name) {
  console.error('Use: npm run create-admin -- <username> <full name>');
  process.exit(1);
}
const db = openDb(process.env.DB_PATH || 'data/chw.db');
if (db.get('SELECT 1 FROM users WHERE username = ?', username)) {
  console.error('This username is already used.');
  process.exit(1);
}
const password = tempPassword();
const id = uuid();
db.run("INSERT INTO users (id,username,name,role,pass_hash,created_at) VALUES (?,?,?,'admin',?,?)", id, username, name, await hashPassword(password), new Date().toISOString());
db.audit(id, 'admin_created_on_server', username);
console.log(`Admin "${username}" is ready.\nTemporary password: ${password}\nYou will choose a new one at first login.`);
db.close();
