// Keeps records on the phone, encrypted.
//
// A random key encrypts everything. That key is itself locked with the person's password, so a
// lost phone shows nothing without it. The key lives in memory only and goes away on lock.
import { uuid } from '../shared/util.js';

const ITERATIONS = 310000; // PBKDF2-SHA256: about 1 second on a low-cost phone.
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = globalThis.crypto && crypto.subtle;
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

function openIdb(name, setup) {
  return new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => setup(r.result);
    r.onsuccess = () => {
      // Another tab wants to erase this data: let go at once, or the erase would wait forever.
      r.result.onversionchange = () => r.result.close();
      ok(r.result);
    };
    r.onerror = () => no(r.error);
  });
}
const erase = (name) => new Promise((ok) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = ok; });
const done = (tx) => new Promise((ok, no) => {
  tx.oncomplete = () => ok();
  tx.onabort = tx.onerror = () => {
    const e = tx.error || new Error('Storage failed');
    if (e.name === 'QuotaExceededError') e.friendly = 'The phone is full. Delete some files, then save again.';
    no(e);
  };
});
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

const vaultDb = () => openIdb('chw-vaults', (d) => d.createObjectStore('vaults', { keyPath: 'username' }));
async function vaultOp(mode, fn) {
  const d = await vaultDb();
  try {
    const tx = d.transaction('vaults', mode);
    const r = fn(tx.objectStore('vaults'));
    const v = r ? await req(r) : undefined;
    if (mode === 'readwrite') await done(tx);
    return v;
  } finally { d.close(); }
}
export const getVault = (username) => vaultOp('readonly', (s) => s.get(username));

async function passwordKey(password, salt) {
  const k = await subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function wrap(raw, password) {
  const salt = random(16);
  const iv = random(12);
  return { salt, iv, wrapped: await subtle.encrypt({ name: 'AES-GCM', iv }, await passwordKey(password, salt), raw) };
}
async function unwrap(vault, password) {
  try {
    return await subtle.decrypt({ name: 'AES-GCM', iv: vault.iv }, await passwordKey(password, vault.salt), vault.wrapped);
  } catch { return null; }
}

// ---- State for the person who is logged in ----
let db = null;
let key = null;
let recs = new Map();
let vaultName = '';
export let me = null; // { user, token, tokenBad, since, owners, team, supervisor, messages, messageVersion, lastSync, clockOff }
export let version = 0; // goes up on every change, so views can cache
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const changed = () => { version += 1; for (const fn of listeners) fn(); };

export async function seal(name, bytes) {
  const iv = random(12);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(name) }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}
export const unseal = (name, box) => subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: enc.encode(name) }, key, box.subarray(12));
const sealJson = (name, v) => seal(name, enc.encode(JSON.stringify(v)));
const unsealJson = async (name, box) => JSON.parse(dec.decode(await unseal(name, box)));

const openData = (userId) => openIdb(`chw-${userId}`, (d) => {
  d.createObjectStore('recs', { keyPath: 'id' });
  d.createObjectStore('photos', { keyPath: 'id' });
  d.createObjectStore('photoq'); // ids of photos waiting to be sent
  d.createObjectStore('kv', { keyPath: 'id' });
});

async function enter(vault, raw) {
  key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  if (db) db.close();
  db = await openData(vault.userId);
  vaultName = vault.username;
  me = await kvGet('me');
  recs = new Map();
  const rows = await req(db.transaction('recs').objectStore('recs').getAll());
  // In groups, so a cheap phone does not run out of memory.
  for (let i = 0; i < rows.length; i += 200) {
    const part = await Promise.all(rows.slice(i, i + 200).map((r) => unsealJson(r.id, r.box)));
    for (const r of part) recs.set(r.id, r);
  }
  changed();
}

/** Opens the data on this phone. Returns false when the password does not match. */
export async function unlock(username, password) {
  const vault = await getVault(username);
  if (!vault) return false;
  const raw = await unwrap(vault, password);
  if (!raw) return false;
  await enter(vault, raw);
  return true;
}

export async function create(user, token, password) {
  await erase(`chw-${user.id}`);
  const raw = random(32);
  const vault = { username: user.username, userId: user.id, unsaved: 0, ...await wrap(raw, password) };
  key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  db = await openData(user.id);
  me = { user, token, since: 0, owners: [], messages: [], messageVersion: 0 };
  await kvSet('me', me);
  await vaultOp('readwrite', (s) => s.put(vault));
  await enter(vault, raw);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

/** Locks the same data with a new password. Returns false when the old one is wrong. */
export async function changeLock(username, oldPassword, newPassword) {
  const vault = await getVault(username);
  const raw = vault && await unwrap(vault, oldPassword);
  if (!raw) return false;
  const fresh = await wrap(raw, newPassword);
  await vaultOp('readwrite', (s) => s.put({ ...vault, ...fresh }));
  return true;
}

export function lock() {
  if (db) db.close();
  db = null; key = null; me = null; vaultName = '';
  recs = new Map();
}

export async function wipe(username, userId) {
  lock();
  await vaultOp('readwrite', (s) => s.delete(username));
  await erase(`chw-${userId}`);
}

export async function kvGet(id) {
  const r = await req(db.transaction('kv').objectStore('kv').get(id));
  return r ? unsealJson(`kv:${id}`, r.box) : null;
}
export async function kvSet(id, v) {
  const box = await sealJson(`kv:${id}`, v);
  if (!db) return;
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put({ id, box });
  await done(tx);
}
export async function kvDel(id) {
  if (!db) return;
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').delete(id);
  await done(tx);
}
export async function setMe(patch) {
  Object.assign(me, patch);
  await kvSet('me', me);
}

// ---- Records ----
async function persist(list, gone = []) {
  const rows = await Promise.all(list.map(async (r) => ({ id: r.id, box: await sealJson(r.id, r) })));
  if (!db) throw Object.assign(new Error('locked'), { friendly: 'The app locked. Enter your password and try again.' });
  const tx = db.transaction('recs', 'readwrite');
  const s = tx.objectStore('recs');
  for (const r of rows) s.put(r);
  for (const id of gone) s.delete(id);
  await done(tx);
  // Kept outside the lock so the login page can warn before unsent work is thrown away.
  const v = await getVault(vaultName);
  if (v && v.unsaved !== unsentCount()) await vaultOp('readwrite', (st) => { st.put({ ...v, unsaved: unsentCount() }); });
}

export const get = (id) => recs.get(id);
export const everything = () => [...recs.values()];
export const list = (type, test) => everything().filter((r) => r.type === type && !r.data.archived && (!test || test(r.data, r)));
export const unsent = () => everything().filter((r) => r.pending).sort((a, b) => a.order - b.order);
export const unsentCount = () => { let n = 0; for (const r of recs.values()) if (r.pending) n += 1; return n; };

const merge = (data, patch) => {
  const out = { ...data };
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined) delete out[k]; else out[k] = v; }
  return out;
};

/** Saves on the phone right away. Sync sends it when there is network. */
export async function save(type, patch, id, ownerId) {
  const old = id && recs.get(id);
  const clean = {};
  for (const [k, v] of Object.entries(patch)) clean[k] = v === undefined ? null : v;
  const r = old
    ? { ...old, data: merge(old.data, clean), pending: { ...old.pending, ...clean }, order: old.pending ? old.order : Date.now(), error: undefined }
    : { id: id || uuid(), type, ownerId: ownerId || me.user.id, rev: 0, data: merge({}, clean), pending: clean, order: Date.now() };
  recs.set(r.id, r);
  try { await persist([r]); } catch (e) {
    if (old) recs.set(r.id, old); else recs.delete(r.id);
    throw e;
  }
  changed();
  return r;
}

/** Takes in one answer from the server: results for what we sent, then new records. */
export async function applySync(sent, res) {
  const touched = new Map();
  const sentById = new Map(sent.map((s) => [s.id, s.set]));
  for (const x of res.results) {
    const r = recs.get(x.id);
    if (!r) continue;
    const n = { ...r };
    if (x.error) n.error = x.error;
    else {
      n.rev = x.rev;
      delete n.error;
      // Keep any answer that changed again while the message was on its way.
      const left = Object.entries(r.pending || {}).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(sentById.get(x.id)[k]));
      if (left.length) n.pending = Object.fromEntries(left); else delete n.pending;
    }
    recs.set(n.id, n);
    touched.set(n.id, n);
  }
  for (const s of res.records) {
    const r = recs.get(s.id);
    const n = { ...r, ...s, data: r && r.pending ? merge(s.data, r.pending) : s.data };
    recs.set(n.id, n);
    touched.set(n.id, n);
  }
  // Records that moved to another worker or team leave this phone.
  const owners = new Set(res.owners);
  const gone = [];
  for (const r of recs.values()) if (!owners.has(r.ownerId) && !r.pending) gone.push(r.id);
  for (const id of gone) { recs.delete(id); touched.delete(id); }
  if (touched.size || gone.length) await persist([...touched.values()], gone);
  await setMe({ since: res.next, owners: res.owners });
  if (touched.size || gone.length) changed();
}

// ---- Photos ----
export async function putPhoto(id, bytes, sent) {
  const box = await seal(`photo:${id}`, bytes);
  const tx = db.transaction(['photos', 'photoq'], 'readwrite');
  tx.objectStore('photos').put({ id, box });
  if (!sent) tx.objectStore('photoq').put(1, id);
  await done(tx);
}
export async function getPhoto(id) {
  const r = await req(db.transaction('photos').objectStore('photos').get(id));
  return r ? unseal(`photo:${id}`, r.box) : null;
}
/** Ids of photos on this phone that are used by a record and not yet on the server. */
export async function photosToSend() {
  const ids = await req(db.transaction('photoq').objectStore('photoq').getAllKeys());
  const used = new Set(everything().map((r) => r.data.photo).filter(Boolean));
  return ids.filter((id) => used.has(id));
}
export async function photoSent(id) {
  const tx = db.transaction('photoq', 'readwrite');
  tx.objectStore('photoq').delete(id);
  await done(tx);
}
