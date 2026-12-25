import http from 'node:http';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import * as auth from './auth.js';
import { sync, visibleOwners, listMessages } from './sync.js';
import { report } from './reports.js';
import { seedMessages } from './messages.js';
import { COUNTIES } from '../public/shared/schema.js';
import { uuid, isUuid, isDay, daysBetween } from '../public/shared/util.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const MAX_JSON = 1024 * 1024;
const MAX_PHOTO = 400 * 1024;

const SECURITY = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()',
  'Strict-Transport-Security': 'max-age=31536000',
};

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new HttpError(status, code, message); };

/** Loads and compresses the app files once. The service worker gets the list and a version. */
function loadStatic() {
  const files = new Map();
  const walk = (dir, base) => {
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p, `${base}${n}/`);
      else files.set(base + n, readFileSync(p));
    }
  };
  walk(PUBLIC, '/');
  const hash = createHash('sha256');
  for (const [n, b] of files) hash.update(n).update(b);
  const version = hash.digest('hex').slice(0, 12);
  const shell = [...files.keys()].filter((n) => n !== '/sw.js' && n !== '/index.html');
  files.set('/sw.js', Buffer.from(files.get('/sw.js').toString()
    .replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['/', ...shell]))));
  files.set('/', files.get('/index.html'));
  const out = new Map();
  for (const [n, body] of files) {
    const type = MIME[n === '/' ? '.html' : extname(n)] || 'application/octet-stream';
    const text = !type.startsWith('image/png');
    out.set(n, { type, body, gzip: text && gzipSync(body, { level: 9 }), br: text && brotliCompressSync(body), etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"` });
  }
  return out;
}

async function readBody(req, limit) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) fail(413, 'too_big', 'This is too big to send.');
    parts.push(c);
  }
  return Buffer.concat(parts);
}

async function readJson(req) {
  const b = await readBody(req, MAX_JSON);
  try {
    const v = JSON.parse(b.toString('utf8') || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* handled below */ }
  return fail(400, 'bad_json', 'The request could not be read.');
}

const publicUser = (u) => ({
  id: u.id, username: u.username, name: u.name, role: u.role, phone: u.phone, county: u.county, district: u.district,
  community: u.community, supervisorId: u.supervisor_id, active: !!u.active, mustChange: !!u.must_change, lastSync: u.last_sync,
});

export function createApp(db, { trustProxy = false, log = () => {} } = {}) {
  seedMessages(db);
  const statics = loadStatic();
  const byName = new auth.Limiter(8, 15 * 60000);
  const byAddress = new auth.Limiter(60, 15 * 60000);

  const address = (req) => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;

  function endSessions(userId, except = '') {
    db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, except);
  }

  function cleanUser(b, old) {
    const u = {
      name: b.name ?? old?.name, username: b.username ?? old?.username, role: b.role ?? old?.role, phone: b.phone ?? old?.phone ?? '',
      county: b.county ?? old?.county ?? '', district: b.district ?? old?.district ?? '', community: b.community ?? old?.community ?? '',
      supervisor_id: (b.supervisorId === undefined ? old?.supervisor_id : b.supervisorId) || null,
      active: b.active === undefined ? old?.active ?? 1 : b.active ? 1 : 0,
    };
    for (const k of ['name', 'username', 'role', 'phone', 'county', 'district', 'community']) {
      if (typeof u[k] !== 'string' || u[k].length > 80) fail(400, 'invalid', `Check the ${k}.`);
      u[k] = u[k].trim();
    }
    u.username = u.username.toLowerCase();
    if (!u.name) fail(400, 'invalid', 'Enter the name.');
    if (!/^[a-z0-9._-]{3,30}$/.test(u.username)) fail(400, 'invalid', 'Username: use 3 to 30 small letters, numbers, dots or dashes.');
    if (!['chw', 'supervisor', 'admin'].includes(u.role)) fail(400, 'invalid', 'Choose a role.');
    if (u.county && !COUNTIES.includes(u.county)) fail(400, 'invalid', 'Choose a county.');
    if (u.role !== 'chw') u.supervisor_id = null;
    if (u.supervisor_id && db.get('SELECT role FROM users WHERE id = ?', u.supervisor_id)?.role !== 'supervisor') fail(400, 'invalid', 'Choose a supervisor from the list.');
    if (db.get('SELECT 1 FROM users WHERE username = ? AND id <> ?', u.username, old?.id || '')) fail(409, 'taken', 'This username is already used.');
    return u;
  }

  // [method, pattern, options, handler]. Options: open = no login needed, early = allowed before
  // the temporary password is changed, roles = who may call it.
  const routes = [
    ['POST', /^\/api\/login$/, { open: true }, async ({ req }) => {
      const b = await readJson(req);
      const username = String(b.username || '').trim().toLowerCase().slice(0, 60);
      const ip = address(req);
      if (byName.blocked(username) || byAddress.blocked(ip)) fail(429, 'slow_down', 'Too many tries. Wait 15 minutes, then try again.');
      const u = db.get('SELECT * FROM users WHERE username = ?', username);
      const good = await auth.verifyPassword(String(b.password || '').slice(0, 200), u ? u.pass_hash : auth.DUMMY_HASH);
      if (!u || !good) {
        byName.fail(username);
        byAddress.fail(ip);
        db.audit(u ? u.id : null, 'login_failed');
        fail(401, 'bad_login', 'The username or password is not correct.');
      }
      if (!u.active) fail(403, 'account_off', 'This account is turned off. Call your supervisor.');
      byName.clear(username);
      db.audit(u.id, 'login');
      return { token: auth.createSession(db, u.id), user: publicUser(u) };
    }],

    ['POST', /^\/api\/logout$/, { early: true }, ({ session }) => {
      db.run('DELETE FROM sessions WHERE token_hash = ?', session.hash);
      return {};
    }],

    ['POST', /^\/api\/password$/, { early: true }, async ({ req, user, session }) => {
      const b = await readJson(req);
      if (byName.blocked(user.username)) fail(429, 'slow_down', 'Too many tries. Wait 15 minutes, then try again.');
      if (!await auth.verifyPassword(String(b.current || ''), user.pass_hash)) {
        byName.fail(user.username);
        fail(400, 'bad_password', 'The current password is not correct.');
      }
      const problem = auth.passwordProblem(b.next, user.username) || (b.next === b.current ? 'Choose a new password, not the old one.' : null);
      if (problem) fail(400, 'weak_password', problem);
      db.run('UPDATE users SET pass_hash = ?, must_change = 0 WHERE id = ?', await auth.hashPassword(b.next), user.id);
      endSessions(user.id, session.hash);
      db.audit(user.id, 'password_changed');
      return {};
    }],

    ['POST', /^\/api\/sync$/, { roles: ['chw', 'supervisor'] }, async ({ req, user }) => sync(db, user, await readJson(req))],

    ['PUT', /^\/api\/photos\/([0-9a-f-]+)$/, { roles: ['chw'] }, async ({ req, user, params }) => {
      if (!isUuid(params[0])) fail(400, 'invalid', 'The photo is not valid.');
      const bytes = await readBody(req, MAX_PHOTO);
      if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail(400, 'invalid', 'The photo is not valid.');
      const old = db.get('SELECT owner_id FROM photos WHERE id = ?', params[0]);
      if (old && old.owner_id !== user.id) fail(403, 'forbidden', 'You cannot change this photo.');
      if (!old) db.run('INSERT INTO photos VALUES (?,?,?,?)', params[0], user.id, bytes, new Date().toISOString());
      return {};
    }],

    ['GET', /^\/api\/photos\/([0-9a-f-]+)$/, { roles: ['chw', 'supervisor'] }, ({ user, params }) => {
      const p = db.get('SELECT * FROM photos WHERE id = ?', params[0]);
      if (!p || !visibleOwners(db, user).includes(p.owner_id)) fail(404, 'not_found', 'Photo not found.');
      if (user.id !== p.owner_id) db.audit(user.id, 'photo_view', p.id);
      return { raw: Buffer.from(p.bytes), type: 'image/jpeg' };
    }],

    ['GET', /^\/api\/report$/, { roles: ['supervisor', 'admin'] }, ({ url, user }) => {
      const q = Object.fromEntries(url.searchParams);
      if (!isDay(q.from) || !isDay(q.to) || q.from > q.to || daysBetween(q.from, q.to) > 366) fail(400, 'invalid', 'Choose dates up to one year apart.');
      return report(db, user, q);
    }],

    ['GET', /^\/api\/users$/, { roles: ['admin'] }, () => ({
      users: db.all('SELECT * FROM users ORDER BY active DESC, role, name').map(publicUser),
    })],

    ['POST', /^\/api\/users$/, { roles: ['admin'] }, async ({ req, user }) => {
      const u = cleanUser(await readJson(req));
      const password = auth.tempPassword();
      const id = uuid();
      db.run(`INSERT INTO users (id,username,name,role,phone,county,district,community,supervisor_id,pass_hash,must_change,active,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)`, id, u.username, u.name, u.role, u.phone, u.county, u.district, u.community, u.supervisor_id, await auth.hashPassword(password), u.active, new Date().toISOString());
      db.audit(user.id, 'user_added', `${u.username} (${u.role})`);
      return { user: publicUser(db.get('SELECT * FROM users WHERE id = ?', id)), password };
    }],

    ['PATCH', /^\/api\/users\/([0-9a-f-]+)$/, { roles: ['admin'] }, async ({ req, user, params }) => {
      const b = await readJson(req);
      const old = db.get('SELECT * FROM users WHERE id = ?', params[0]) || fail(404, 'not_found', 'Person not found.');
      const u = cleanUser(b, old);
      if (old.id === user.id && (!u.active || u.role !== 'admin')) fail(400, 'invalid', 'You cannot turn off or change the role of your own account.');
      if (u.role !== old.role && db.get('SELECT 1 FROM records WHERE owner_id = ? LIMIT 1', old.id)) fail(400, 'invalid', 'This person has records. Make a new account for the new role.');
      if (u.role !== old.role && db.get('SELECT 1 FROM users WHERE supervisor_id = ? LIMIT 1', old.id)) fail(400, 'invalid', 'Move this supervisor\'s team first.');
      db.tx(() => {
        db.run('UPDATE users SET username=?,name=?,role=?,phone=?,county=?,district=?,community=?,supervisor_id=?,active=? WHERE id=?',
          u.username, u.name, u.role, u.phone, u.county, u.district, u.community, u.supervisor_id, u.active, old.id);
        if (u.supervisor_id !== old.supervisor_id) db.touchOwner(old.id);
        db.audit(user.id, u.active !== old.active ? (u.active ? 'user_turned_on' : 'user_turned_off') : 'user_changed', u.username);
      });
      return { user: publicUser(db.get('SELECT * FROM users WHERE id = ?', old.id)) };
    }],

    ['POST', /^\/api\/users\/([0-9a-f-]+)\/reset$/, { roles: ['admin'] }, async ({ user, params }) => {
      const u = db.get('SELECT * FROM users WHERE id = ?', params[0]) || fail(404, 'not_found', 'Person not found.');
      const password = auth.tempPassword();
      db.run('UPDATE users SET pass_hash = ?, must_change = 1 WHERE id = ?', await auth.hashPassword(password), u.id);
      endSessions(u.id);
      byName.clear(u.username);
      db.audit(user.id, 'password_reset', u.username);
      return { password };
    }],

    // Gives a former health worker's households and patients to the person who takes over.
    ['POST', /^\/api\/users\/([0-9a-f-]+)\/handover$/, { roles: ['admin'] }, async ({ req, user, params }) => {
      const b = await readJson(req);
      const a = db.get("SELECT * FROM users WHERE id = ? AND role='chw'", params[0]) || fail(404, 'not_found', 'Person not found.');
      const to = db.get("SELECT * FROM users WHERE id = ? AND role='chw' AND active=1", String(b.to || '')) || fail(400, 'invalid', 'Choose who takes over.');
      if (a.active) fail(400, 'invalid', 'Turn off the old account first.');
      if (a.id === to.id) fail(400, 'invalid', 'Choose a different person.');
      const n = db.tx(() => {
        const r = db.run('UPDATE records SET owner_id = ? WHERE owner_id = ?', to.id, a.id);
        db.run('UPDATE photos SET owner_id = ? WHERE owner_id = ?', to.id, a.id);
        db.touchOwner(to.id);
        db.audit(user.id, 'handover', `${a.username} to ${to.username}, ${r.changes} records`);
        return Number(r.changes);
      });
      return { moved: n };
    }],

    ['GET', /^\/api\/messages$/, { roles: ['admin'] }, () => ({ messages: listMessages(db, true) })],

    ['PUT', /^\/api\/messages\/([0-9a-f-]+)$/, { roles: ['admin'] }, async ({ req, user, params }) => {
      const b = await readJson(req);
      const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
      if (!isUuid(params[0]) || !text(b.title, 100) || !text(b.topic, 40)) fail(400, 'invalid', 'Enter a title and a topic.');
      if (!Array.isArray(b.points) || !b.points.length || b.points.length > 15 || !b.points.every((p) => text(p, 300))) fail(400, 'invalid', 'Write 1 to 15 short lines.');
      db.tx(() => {
        db.run(`INSERT INTO messages (id,topic,title,points,sort,active) VALUES (?,?,?,?,100,?)
          ON CONFLICT(id) DO UPDATE SET topic=excluded.topic,title=excluded.title,points=excluded.points,active=excluded.active`,
        params[0], b.topic.trim(), b.title.trim(), JSON.stringify(b.points.map((p) => p.trim())), b.active === false ? 0 : 1);
        db.bump('messages');
        db.audit(user.id, 'message_saved', b.title.trim());
      });
      return {};
    }],

    ['GET', /^\/api\/audit$/, { roles: ['admin'] }, ({ url }) => {
      const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
      return { entries: db.all('SELECT a.id, a.at, a.action, a.detail, u.name FROM audit a LEFT JOIN users u ON u.id = a.user_id WHERE a.id < ? ORDER BY a.id DESC LIMIT 100', before) };
    }],
  ];

  async function api(req, url) {
    const route = routes.find(([m, p]) => m === req.method && p.test(url.pathname));
    if (!route) fail(404, 'not_found', 'Not found.');
    const [, pattern, options, handler] = route;
    const ctx = { req, url, params: url.pathname.match(pattern).slice(1) };
    if (!options.open) {
      const token = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      const session = auth.readSession(db, token && token[1]);
      if (!session) fail(401, 'signed_out', 'Please log in again.');
      if (!session.user.active) fail(403, 'account_off', 'This account is turned off. Call your supervisor.');
      if (session.user.must_change && !options.early) fail(403, 'must_change', 'Choose a new password first.');
      if (options.roles && !options.roles.includes(session.user.role)) fail(403, 'forbidden', 'You are not allowed to do this.');
      Object.assign(ctx, { session, user: session.user });
    }
    return handler(ctx);
  }

  function send(req, res, status, headers, body, small) {
    const accept = String(req.headers['accept-encoding'] || '');
    let out = body;
    const h = { ...SECURITY, ...headers, Vary: 'Accept-Encoding' };
    const pick = small || (body.length > 600 && String(headers['Content-Type']).includes('json') ? { gzip: gzipSync(body) } : {});
    if (pick.br && /\bbr\b/.test(accept)) { out = pick.br; h['Content-Encoding'] = 'br'; } else if (pick.gzip && /\bgzip\b/.test(accept)) { out = pick.gzip; h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = out.length;
    res.writeHead(status, h);
    res.end(req.method === 'HEAD' ? undefined : out);
  }

  const server = http.createServer(async (req, res) => {
    const json = (status, v) => send(req, res, status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, Buffer.from(JSON.stringify(v)));
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/healthz') return json(200, { ok: true });
      if (url.pathname.startsWith('/api/')) {
        const r = await api(req, url);
        if (r.raw) return send(req, res, 200, { 'Content-Type': r.type, 'Cache-Control': 'no-store' }, r.raw);
        return json(200, r);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'bad_method', 'Not allowed.');
      const f = statics.get(url.pathname) || fail(404, 'not_found', 'Not found.');
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, { ...SECURITY, ETag: f.etag }); return res.end(); }
      return send(req, res, 200, { 'Content-Type': f.type, 'Cache-Control': 'no-cache', ETag: f.etag }, f.body, f);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpError) {
        if (e.status === 413) res.setHeader('Connection', 'close');
        return json(e.status, { code: e.code, error: e.message });
      }
      log(e);
      return json(500, { code: 'server_error', error: 'Something went wrong on the server. Try again later.' });
    }
  });
  // Slow village networks need time; the limits still stop stuck connections.
  server.requestTimeout = 180000;
  server.headersTimeout = 60000;
  return server;
}
