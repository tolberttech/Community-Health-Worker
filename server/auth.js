import { scrypt, randomBytes, timingSafeEqual, createHash, randomInt } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_MS = 30 * 86400000;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, 32, COST);
  return `${salt.toString('base64')}:${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((s) => Buffer.from(s, 'base64'));
  const got = await scryptAsync(password.normalize('NFKC'), salt, 32, COST);
  return timingSafeEqual(got, key);
}

// Checked when the username does not exist, so both answers take the same time.
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

export function passwordProblem(password, username = '') {
  if (typeof password !== 'string' || password.length < 8) return 'Use 8 or more letters and numbers.';
  if (password.length > 200) return 'The password is too long.';
  if (/^(.)\1+$/.test(password) || /^(12345678|password|liberia)/i.test(password)) return 'This password is too easy to guess.';
  if (username && password.toLowerCase().includes(username.toLowerCase())) return 'Do not put your username in the password.';
  return null;
}

/** A temporary password that is easy to read out over the phone. */
export function tempPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const part = () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  return `${part()}-${part()}-${randomInt(10, 100)}`;
}

const hashToken = (t) => createHash('sha256').update(t).digest('hex');

export function createSession(db, userId, now = Date.now()) {
  const token = randomBytes(32).toString('base64url');
  db.run('DELETE FROM sessions WHERE expires_at < ?', now);
  db.run('INSERT INTO sessions VALUES (?,?,?,?)', hashToken(token), userId, now, now + SESSION_MS);
  return token;
}

export function readSession(db, token, now = Date.now()) {
  if (!token) return null;
  const h = hashToken(token);
  const s = db.get('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?', h, now);
  if (!s) return null;
  // Keep people signed in while they use the app; write at most once a day.
  if (s.expires_at - now < SESSION_MS - 86400000) db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now + SESSION_MS, h);
  return { hash: h, user: db.get('SELECT * FROM users WHERE id = ?', s.user_id) };
}

/** Slows down password guessing. Counts failures per username and per address. */
export class Limiter {
  constructor(max, windowMs) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }

  blocked(key, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h) return false;
    if (now - h.start > this.windowMs) { this.hits.delete(key); return false; }
    return h.n >= this.max;
  }

  fail(key, now = Date.now()) {
    if (this.hits.size > 10000) for (const [k, h] of this.hits) if (now - h.start > this.windowMs) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || now - h.start > this.windowMs) this.hits.set(key, { n: 1, start: now });
    else h.n += 1;
  }

  clear(key) { this.hits.delete(key); }
}
