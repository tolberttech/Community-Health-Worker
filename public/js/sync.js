// Talks to the server. Everything here may fail at any time; the app keeps working without it.
import * as store from './store.js';

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; this.friendly = message; }
}
const NO_NET = 'No network. Try again when you have signal.';

export async function api(method, path, body, opts = {}) {
  const stop = new AbortController();
  // Long enough for a weak 2G link, short enough to not hang all day.
  const t = setTimeout(() => stop.abort(), opts.timeout || 60000);
  const headers = {};
  const token = store.me && store.me.token;
  if (token && !opts.open) headers.Authorization = `Bearer ${token}`;
  if (body && !opts.raw) headers['Content-Type'] = 'application/json';
  let status;
  let ok;
  let out;
  try {
    const res = await fetch(`/api/${path}`, { method, headers, body: opts.raw ? body : body && JSON.stringify(body), signal: stop.signal, cache: 'no-store', credentials: 'omit' });
    ({ status, ok } = res);
    out = opts.binary && ok ? await res.arrayBuffer() : await res.json();
  } catch {
    throw new ApiError(0, 'offline', NO_NET);
  } finally { clearTimeout(t); }
  if (!ok) {
    const e = new ApiError(status, out.code, out.error);
    if (!opts.open && store.me) {
      if (e.code === 'signed_out') await store.setMe({ tokenBad: true });
      if (e.code === 'account_off') document.dispatchEvent(new CustomEvent('account-off'));
    }
    throw e;
  }
  return out;
}

export const status = { state: 'idle', message: '' };
const listeners = new Set();
export const onStatus = (fn) => listeners.add(fn);
function set(state, message = '') {
  status.state = state;
  status.message = message;
  for (const fn of listeners) fn();
}

const BATCH = 20; // small, so a dropped connection loses little
let running = null;
let timer;
let wait = 0;

async function run() {
  const user = store.me.user.id;
  const still = () => store.me && store.me.user.id === user;
  for (;;) {
    const sent = store.unsent().filter((r) => !r.error).slice(0, BATCH).map((r) => ({ id: r.id, type: r.type, ownerId: r.ownerId, set: r.pending }));
    const res = await api('POST', 'sync', { since: store.me.since, changes: sent, messageVersion: store.me.messageVersion });
    if (!still()) return;
    await store.applySync(sent, res);
    const patch = { supervisor: res.supervisor, team: res.team, lastSync: new Date().toISOString(), clockOff: Math.abs(Date.now() - Date.parse(res.serverTime)) > 12 * 3600000 };
    if (res.messages) { patch.messages = res.messages; patch.messageVersion = res.messageVersion; }
    await store.setMe(patch);
    if (!res.more && !store.unsent().some((r) => !r.error)) break;
  }
  // Words first, pictures last.
  for (const id of await store.photosToSend()) {
    const bytes = await store.getPhoto(id);
    if (!still()) return;
    await api('PUT', `photos/${id}`, bytes, { raw: true, timeout: 170000 });
    if (!still()) return;
    await store.photoSent(id);
  }
}

export function syncNow() {
  if (!store.me || store.me.user.role === 'admin' || store.me.user.mustChange) return Promise.resolve();
  if (running) return running;
  clearTimeout(timer);
  if (store.me.tokenBad) { set('login', 'Log in again to send your records.'); return Promise.resolve(); }
  set('busy');
  running = run()
    .then(() => { wait = 0; set('idle'); schedule(10 * 60000); })
    .catch((e) => {
      if (!store.me) return;
      if (e.code === 'signed_out') { set('login', 'Log in again to send your records.'); return; }
      if (!e.friendly) console.error(e);
      set(e.code === 'offline' ? 'offline' : 'error', e.friendly || 'Sync failed. Your records are safe on this phone.');
      wait = Math.min(wait ? wait * 2 : 30000, 15 * 60000);
      schedule(wait);
    })
    .finally(() => { running = null; });
  return running;
}
function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, ms);
}
/** Call after a save: waits a moment so several saves go together. */
export const syncSoon = () => { if (!running) schedule(2000); else running.then(() => schedule(2000)); };
export const stopSync = () => { clearTimeout(timer); wait = 0; set('idle'); };
window.addEventListener('online', () => { wait = 0; syncNow(); });
window.addEventListener('offline', () => { if (store.me) set('offline', NO_NET); });
