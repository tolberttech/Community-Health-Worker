import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { hashPassword } from '../server/auth.js';
import { seedDemo } from '../server/seed-demo.js';
import { uuid, today, addDays } from '../public/shared/util.js';

const PASS = 'palm-river-77';
async function setup(t, seed) {
  const db = openDb(':memory:');
  if (seed) await seedDemo(db);
  const app = createApp(db);
  await new Promise((ok) => { app.listen(0, '127.0.0.1', ok); });
  t.after(() => { app.closeAllConnections(); app.close(); db.close(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  const hash = await hashPassword(PASS);
  const add = (username, role, boss = null, must = 0) => {
    const id = uuid();
    db.run('INSERT INTO users (id,username,name,role,supervisor_id,pass_hash,must_change,created_at) VALUES (?,?,?,?,?,?,?,?)', id, username, username, role, boss, hash, must, 'now');
    return id;
  };
  const call = async (token, method, path, body, raw) => {
    const r = await fetch(`${base}/api/${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: raw ? body : body && JSON.stringify(body) });
    const type = r.headers.get('content-type');
    return { status: r.status, body: type.includes('json') ? await r.json() : await r.arrayBuffer() };
  };
  const login = async (username, password = PASS) => (await call(null, 'POST', 'login', { username, password })).body.token;
  return { db, base, add, call, login };
}
const home = (x = {}) => ({ id: uuid(), type: 'household', set: { head: 'A', community: 'B', consent: true, date: today(), ...x } });

test('login, lockout and forced password change', async (t) => {
  const s = await setup(t);
  s.add('mary', 'chw', null, 1);
  s.add('john', 'chw');
  const token = await s.login('mary');
  assert.equal((await s.call(token, 'POST', 'sync', {})).body.code, 'must_change');
  assert.equal((await s.call(token, 'POST', 'password', { current: PASS, next: 'short' })).status, 400);
  assert.equal((await s.call(token, 'POST', 'password', { current: PASS, next: 'mango-tree-55' })).status, 200);
  assert.equal((await s.call(token, 'POST', 'sync', {})).status, 200);
  assert.equal((await s.call(null, 'POST', 'sync', {})).status, 401);
  for (let i = 0; i < 8; i += 1) assert.equal((await s.call(null, 'POST', 'login', { username: 'john', password: 'x' })).status, 401);
  assert.equal((await s.call(null, 'POST', 'login', { username: 'john', password: PASS })).status, 429);
});

test('each role sees only what it should', async (t) => {
  const s = await setup(t);
  const boss = s.add('boss', 'supervisor');
  s.add('boss2', 'supervisor');
  s.add('ann', 'chw', boss);
  s.add('ben', 'chw');
  s.add('root', 'admin');
  const [ann, ben, b1, b2, root] = await Promise.all(['ann', 'ben', 'boss', 'boss2', 'root'].map((u) => s.login(u)));
  const h = home();
  assert.equal((await s.call(ann, 'POST', 'sync', { changes: [h] })).body.results[0].rev, 1);
  const count = async (tok) => (await s.call(tok, 'POST', 'sync', {})).body.records.length;
  assert.deepEqual([await count(ann), await count(ben), await count(b1), await count(b2)], [1, 0, 1, 0]);
  assert.equal((await s.call(root, 'POST', 'sync', {})).status, 403);
  // Another worker cannot change it or link to it.
  assert.ok((await s.call(ben, 'POST', 'sync', { changes: [{ ...h, set: { head: 'Z' } }] })).body.results[0].error);
  const person = { id: uuid(), type: 'patient', set: { householdId: h.id, name: 'P', sex: 'f', dob: '2000-01-01' } };
  assert.ok((await s.call(ben, 'POST', 'sync', { changes: [person] })).body.results[0].error);
  assert.equal((await s.call(ann, 'POST', 'sync', { changes: [person] })).body.results[0].rev, 1);
  // A supervisor cannot rewrite patient records, and a worker cannot write the supervisor's answer.
  assert.ok((await s.call(b1, 'POST', 'sync', { changes: [{ ...person, set: { name: 'Q' } }] })).body.results[0].error);
  const c = { id: uuid(), type: 'case', set: { patientId: person.id, date: today(), symptoms: ['fever'], level: 'urgent' } };
  assert.ok((await s.call(ann, 'POST', 'sync', { changes: [{ ...c, set: { ...c.set, ackAt: today() } }] })).body.results[0].error);
  await s.call(ann, 'POST', 'sync', { changes: [c] });
  assert.equal((await s.call(b1, 'POST', 'sync', { changes: [{ ...c, set: { ackAt: today() } }] })).body.results[0].rev, 2);
  assert.ok((await s.call(b2, 'POST', 'sync', { changes: [{ ...c, set: { ackNote: 'x' } }] })).body.results[0].error);
  // Pages for other roles.
  assert.equal((await s.call(ann, 'GET', 'users')).status, 403);
  assert.equal((await s.call(b1, 'GET', 'audit')).status, 403);
  assert.equal((await s.call(ann, 'GET', `report?from=${today()}&to=${today()}`)).status, 403);
});

test('sync: retry is safe, edits merge, history is kept, bad data is refused alone', async (t) => {
  const s = await setup(t);
  const boss = s.add('boss', 'supervisor');
  s.add('ann', 'chw', boss);
  const ann = await s.login('ann');
  const b = await s.login('boss');
  const h = home();
  const p = { id: uuid(), type: 'patient', set: { householdId: h.id, name: 'P', sex: 'f', dob: '2000-01-01' } };
  const r = { id: uuid(), type: 'referral', set: { patientId: p.id, date: today(), urgency: 'now', facility: 'Clinic', reason: 'x', status: 'sent' } };
  const send = async (tok, ...changes) => (await s.call(tok, 'POST', 'sync', { changes })).body.results;
  const bad = { id: uuid(), type: 'visit', set: { kind: 'routine', date: '2999-01-01', found: 'yes' } };
  const first = await send(ann, h, p, r, bad, { id: 'x', type: 'constructor', set: {} });
  assert.deepEqual(first.map((x) => Boolean(x.error)), [false, false, false, true, true]);
  assert.equal((await send(ann, r))[0].rev, 1, 'sending again changes nothing');
  await send(b, { ...r, set: { status: 'arrived', feedback: 'Seen' } });
  await send(ann, { ...r, set: { transport: 'bike' } });
  const got = (await s.call(ann, 'POST', 'sync', { since: 0 })).body.records.find((x) => x.id === r.id);
  assert.equal(got.data.status, 'arrived');
  assert.equal(got.data.transport, 'bike');
  assert.equal(got.rev, 3);
  assert.equal(s.db.get('SELECT COUNT(*) n FROM record_history WHERE record_id = ?', r.id).n, 2);
  // Required answers cannot be removed later.
  assert.ok((await send(ann, { ...h, set: { head: null } }))[0].error);
});

test('download comes in pages with nothing lost', async (t) => {
  const s = await setup(t);
  s.add('ann', 'chw');
  const ann = await s.login('ann');
  for (let i = 0; i < 5; i += 1) await s.call(ann, 'POST', 'sync', { changes: Array.from({ length: 100 }, () => home()) });
  const ids = new Set();
  let since = 0;
  for (;;) {
    const { body } = await s.call(ann, 'POST', 'sync', { since });
    body.records.forEach((x) => ids.add(x.id));
    since = body.next;
    if (!body.more) break;
  }
  assert.equal(ids.size, 500);
});

test('turning off an account and handing over records', async (t) => {
  const s = await setup(t);
  const boss = s.add('boss', 'supervisor');
  const annId = s.add('ann', 'chw', boss);
  const benId = s.add('ben', 'chw');
  s.add('root', 'admin');
  const [ann, ben, b, root] = await Promise.all(['ann', 'ben', 'boss', 'root'].map((u) => s.login(u)));
  const h = home();
  await s.call(ann, 'POST', 'sync', { changes: [h] });
  const cursor = (await s.call(ben, 'POST', 'sync', {})).body.next;
  assert.equal((await s.call(root, 'POST', `users/${annId}/handover`, { to: benId })).status, 400, 'account must be off first');
  await s.call(root, 'PATCH', `users/${annId}`, { active: false });
  assert.equal((await s.call(ann, 'POST', 'sync', {})).body.code, 'account_off');
  assert.equal((await s.call(null, 'POST', 'login', { username: 'ann', password: PASS })).body.code, 'account_off');
  assert.equal((await s.call(root, 'POST', `users/${annId}/handover`, { to: benId })).body.moved, 1);
  assert.equal((await s.call(ben, 'POST', 'sync', { since: cursor })).body.records[0].id, h.id);
  // Moving a worker to a supervisor sends the older records to that supervisor.
  const before = (await s.call(b, 'POST', 'sync', {})).body.next;
  await s.call(root, 'PATCH', `users/${benId}`, { supervisorId: boss });
  assert.equal((await s.call(b, 'POST', 'sync', { since: before })).body.records.length, 1);
});

test('photos are private and must be pictures', async (t) => {
  const s = await setup(t);
  const boss = s.add('boss', 'supervisor');
  s.add('ann', 'chw', boss);
  s.add('ben', 'chw');
  const [ann, ben, b] = await Promise.all(['ann', 'ben', 'boss'].map((u) => s.login(u)));
  const id = uuid();
  const jpg = new Uint8Array(500).fill(1);
  jpg.set([0xff, 0xd8]);
  assert.equal((await s.call(ann, 'PUT', `photos/${id}`, new Uint8Array(500), true)).status, 400);
  assert.equal((await s.call(ann, 'PUT', `photos/${id}`, jpg, true)).status, 200);
  assert.equal((await s.call(ben, 'GET', `photos/${id}`)).status, 404);
  assert.equal((await s.call(ben, 'PUT', `photos/${id}`, jpg, true)).status, 403);
  assert.equal((await s.call(b, 'GET', `photos/${id}`)).body.byteLength, 500);
});

test('report adds up and has no patient names', async (t) => {
  const s = await setup(t, true);
  const tok = await s.login('demo.supervisor', 'demo-only-2468');
  const { body } = await s.call(tok, 'GET', `report?from=${addDays(today(), -29)}&to=${today()}`);
  assert.equal(body.totals.households, 36);
  assert.equal(body.weeks.reduce((a, w) => a + w.n, 0), body.totals.visits);
  assert.equal(body.workers.reduce((a, w) => a + w.visits, 0), body.totals.visits);
  assert.ok(body.totals.muacRed + body.totals.muacYellow > 0);
  assert.equal(body.priority.length, 1);
  assert.ok(!JSON.stringify(body).includes('Sample'));
  const one = await s.call(tok, 'GET', `report?from=${today()}&to=${today()}&chw=${body.workers[0].id}`);
  assert.equal(one.body.workers.length, 1);
  assert.equal((await s.call(tok, 'GET', 'report?from=x&to=y')).status, 400);
});

test('app files: security headers and full offline list', async (t) => {
  const s = await setup(t);
  const r = await fetch(`${s.base}/`);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  const sw = await (await fetch(`${s.base}/sw.js`)).text();
  assert.ok(!sw.includes('__FILES__') && !sw.includes('__VERSION__'));
  for (const f of JSON.parse(sw.match(/FILES = (\[.*\]);/)[1])) assert.equal((await fetch(s.base + f)).status, 200, f);
  for (const p of ['/../server/app.js', '/%2e%2e/package.json', '/data/chw.db']) assert.equal((await fetch(s.base + p)).status, 404);
});
