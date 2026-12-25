// Starts the app: login, lock, page switching and the top and bottom bars.
import * as store from './store.js';
import { h, icon, button, linkButton, toast, busy, replace, empty } from './dom.js';
import { api, syncNow, stopSync, status, onStatus } from './sync.js';
import * as care from './care.js';
import * as manage from './manage.js';

const LOCK_MS = 5 * 60000;
const root = document.getElementById('app');
let main;
let lastTouch = Date.now();
let lastHash = '';

const ROUTES = {
  all: [
    [/^more$/, () => moreView()],
    [/^password$/, () => passwordView()],
  ],
  records: [
    [/^people$/, (m, q) => care.peopleView(q)],
    [/^household\/([^/]+)$/, (m) => care.householdView(m[1])],
    [/^person\/([^/]+)$/, (m) => care.personView(m[1])],
    [/^record\/([^/]+)$/, (m) => care.recordView(m[1])],
    [/^referrals$/, () => care.referralsView()],
    [/^talks$/, () => care.talksView()],
    [/^talk\/([^/]+)$/, (m) => care.talkView(m[1])],
  ],
  chw: [
    [/^$/, () => care.todayView()],
    [/^household\/new$/, () => care.householdForm()],
    [/^household\/([^/]+)\/edit$/, (m) => care.householdForm(m[1])],
    [/^household\/([^/]+)\/person$/, (m, q) => care.personForm(m[1], null, q)],
    [/^household\/([^/]+)\/visit$/, (m) => care.visitForm({ householdId: m[1], kind: 'routine' })],
    [/^person\/([^/]+)\/edit$/, (m) => care.personForm(null, m[1])],
    [/^person\/([^/]+)\/visit\/(routine|anc|pnc|child|followup)$/, (m, q) => care.visitForm({ patientId: m[1], kind: m[2], q })],
    [/^person\/([^/]+)\/case$/, (m) => care.caseForm({ patientId: m[1] })],
    [/^person\/([^/]+)\/refer$/, (m, q) => care.referForm({ patientId: m[1], q })],
    [/^person\/([^/]+)\/pregnancy$/, (m) => care.pregnancyForm({ patientId: m[1] })],
    [/^pregnancy\/([^/]+)\/birth$/, (m) => care.birthForm(m[1])],
    [/^event\/new$/, (m, q) => care.eventForm({ q })],
    [/^record\/([^/]+)\/edit$/, (m) => care.editRecord(m[1])],
    [/^talk\/([^/]+)\/log$/, (m) => care.talkLog(m[1])],
  ],
  supervisor: [
    [/^$/, () => manage.dashboardView()],
    [/^alerts$/, () => manage.alertsView()],
    [/^worker\/([^/]+)$/, (m) => manage.workerView(m[1])],
    [/^task\/new$/, (m, q) => care.taskForm(q)],
  ],
  admin: [
    [/^$/, () => manage.dashboardView()],
    [/^users$/, () => manage.usersView()],
    [/^user\/new$/, () => manage.userForm()],
    [/^user\/([^/]+)$/, (m) => manage.userForm(m[1])],
    [/^talks$/, () => manage.adminTalks()],
    [/^edit-talk\/([^/]+)$/, (m) => manage.adminTalk(m[1])],
    [/^audit$/, () => manage.auditView()],
  ],
};
const routesFor = (role) => [...ROUTES[role], ...(role === 'admin' ? [] : ROUTES.records), ...ROUTES.all];
const TABS = {
  chw: [['', 'Today', 'home'], ['people', 'People', 'people'], ['referrals', 'Referrals', 'refer'], ['talks', 'Talks', 'talk'], ['more', 'More', 'more']],
  supervisor: [['', 'Team', 'chart'], ['alerts', 'Alerts', 'alert'], ['people', 'People', 'people'], ['referrals', 'Referrals', 'refer'], ['more', 'More', 'more']],
  admin: [['', 'Totals', 'chart'], ['users', 'Accounts', 'people'], ['talks', 'Talks', 'talk'], ['audit', 'Activity', 'log'], ['more', 'More', 'more']],
};

function current() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  return { path, q: new URLSearchParams(query || '') };
}

let drawing = 0;
async function draw(keepScroll) {
  if (!store.me) return;
  if (store.me.user.mustChange && current().path !== 'password') { replace('password'); return; }
  const mine = drawing += 1;
  const { path, q } = current();
  const y = window.scrollY;
  let view;
  if (!keepScroll) main.replaceChildren(h('p.loading', 'Loading'));
  try {
    let hit;
    const route = routesFor(store.me.user.role).find(([re]) => { hit = path.match(re); return hit; });
    view = route ? await route[1](hit, q) : empty('Page not found.', linkButton('', 'Go to first page', ''));
  } catch (e) {
    if (!store.me) return;
    if (!e.friendly) console.error(e);
    view = empty(e.friendly || 'This page could not open.', button('primary', 'Try again', () => draw()));
  }
  if (mine !== drawing || !store.me) return;
  main.replaceChildren(view);
  bars();
  window.scrollTo(0, keepScroll ? y : 0);
  if (!keepScroll) { const t = main.querySelector('h1'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } }
}

function bars() {
  if (!store.me) return;
  const { path } = current();
  const role = store.me.user.role;
  const tab = path.split('/')[0];
  const onTab = TABS[role].some(([p]) => p === path);
  const n = store.unsentCount();
  const bad = store.unsent().filter((r) => r.error).length;
  const s = status.state;
  const chip = role === 'admin' ? null : h(`button.sync.${s}`, { type: 'button', onclick: () => { if (s === 'login') signOutLock('Log in again with network to send your records.'); else if (bad) location.hash = '#/more'; else syncNow(); } }, icon('sync'),
    s === 'busy' ? 'Sending' : bad ? `${bad} need a fix` : s === 'login' ? 'Log in again' : n ? `${n} to send` : s === 'offline' ? 'Offline' : 'All sent');
  document.querySelector('header .bar').replaceChildren(
    ...(onTab ? [h('span.brand', 'Community Health')] : [button('plain', 'Back', () => (history.length > 1 ? history.back() : replace('')), 'back')]), ...(chip ? [chip] : []));
  document.querySelector('nav.tabs-bar').replaceChildren(...TABS[role].map(([p, label, ic]) => {
    const on = p === tab || (p === 'people' && ['person', 'household'].includes(tab));
    const count = p === 'alerts' ? manage.teamAlerts().length : 0;
    return h('a', { href: `#/${p}`, 'aria-current': on ? 'page' : undefined }, icon(ic), h('span', label), count > 0 && h('span.count', count > 99 ? '99+' : count));
  }));
}

function shell() {
  main = h('main', { id: 'main' });
  root.replaceChildren(h('header', h('div.bar')), main, h('nav.tabs-bar', { 'aria-label': 'Main' }));
}

function start() {
  lastTouch = Date.now();
  shell();
  if (/^#\/password/.test(location.hash) && !store.me.user.mustChange) replace('');
  draw();
  syncNow();
}

// ---- Login ----
function signOutLock(message) {
  stopSync();
  store.lock();
  loginView(message);
}

function loginView(message) {
  const user = h('input', { id: 'username', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: 60 });
  try { user.value = localStorage.getItem('lastUser') || ''; } catch { /* storage may be off */ }
  const pass = h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', maxlength: 200 });
  const error = h('p.error', { role: 'alert' }, message || '');
  const eye = button('plain', 'Show', () => { const on = pass.type === 'password'; pass.type = on ? 'text' : 'password'; eye.textContent = on ? 'Hide' : 'Show'; });
  const submit = h('button.primary.wide', { type: 'submit' }, icon('lock'), 'Log in');
  root.replaceChildren(h('main.login', h('div.lappa'), h('h1', 'Community Health'), h('p', 'For community health workers in Liberia.'),
    h('form', { onsubmit: (e) => {
      e.preventDefault();
      error.textContent = '';
      const name = user.value.trim().toLowerCase();
      if (!name || !pass.value) { error.textContent = 'Enter your username and password.'; return; }
      busy(submit, async () => { const m = await login(name, pass.value, error); if (m) error.textContent = m; });
    } }, h('div.field', h('label', { for: 'username' }, 'Username'), user), h('div.field', h('label', { for: 'password' }, 'Password'), h('div.pair', pass, eye)), error, submit),
    h('p.hint', 'The first login on a phone needs network. After that you can open the app without it. Forgot your password? Call your supervisor.')));
  (user.value ? pass : user).focus();
}

/** Returns a message when login did not work. */
async function login(name, password, error) {
  if (!window.isSecureContext || !crypto.subtle) return 'This app needs a safe address that starts with https.';
  const remember = () => { try { localStorage.setItem('lastUser', name); } catch { /* not needed */ } };
  const opened = await store.unlock(name, password);
  if (opened && !store.me.tokenBad) { remember(); start(); return ''; }

  let r;
  try {
    r = await api('POST', 'login', { username: name, password }, { open: true });
  } catch (e) {
    if (e.code === 'account_off') {
      const v = await store.getVault(name);
      if (v) await store.wipe(name, v.userId);
      return e.friendly;
    }
    if (opened && (e.code === 'offline' || e.status >= 500 || e.status === 429)) { remember(); start(); return ''; }
    if (opened) { store.lock(); return 'Your password was changed. Use the new password.'; }
    if (e.code === 'offline') return await store.getVault(name) ? 'The password is not correct. If it was changed, connect to the network and try again.' : 'The first login on this phone needs network.';
    return e.friendly;
  }
  remember();
  if (opened) {
    await store.setMe({ token: r.token, user: r.user, tokenBad: false });
    start();
    return '';
  }
  const vault = await store.getVault(name);
  if (vault) { oldPasswordView(name, vault, r, password); return ''; }
  await store.create(r.user, r.token, password);
  error.textContent = '';
  firstPassword = r.user.mustChange ? password : '';
  start();
  return '';
}

// The password was changed somewhere else, so this phone's data is still locked with the old one.
function oldPasswordView(name, vault, r, password) {
  const old = h('input', { id: 'old', type: 'password', maxlength: 200 });
  const error = h('p.error', { role: 'alert' });
  const submit = h('button.primary.wide', { type: 'submit' }, 'Open my records');
  const fresh = async () => { await store.create(r.user, r.token, password); firstPassword = r.user.mustChange ? password : ''; start(); };
  root.replaceChildren(h('main.login', h('div.lappa'), h('h1', 'Enter your old password'), h('p', 'Your password was changed. The records on this phone are still locked with the old one.'),
    vault.unsaved > 0 && h('p.result.urgent', `${vault.unsaved} ${vault.unsaved === 1 ? 'record was' : 'records were'} not sent yet. Without the old password they are lost.`),
    h('form', { onsubmit: (e) => {
      e.preventDefault();
      busy(submit, async () => {
        if (!await store.changeLock(name, old.value, password) || !await store.unlock(name, password)) { error.textContent = 'The old password is not correct.'; return; }
        await store.setMe({ token: r.token, user: r.user, tokenBad: false });
        firstPassword = r.user.mustChange ? password : '';
        start();
      });
    } }, h('div.field', h('label', { for: 'old' }, 'Old password'), old), error, submit),
    button('wide', 'I do not know it. Start fresh.', (e) => { if (!vault.unsaved || confirm(`This erases ${vault.unsaved} records that were not sent. Continue?`)) busy(e.currentTarget, fresh); })));
}

// ---- Password, settings ----
let firstPassword = '';
function passwordView() {
  const u = store.me.user;
  const first = u.mustChange;
  const now = h('input', { id: 'now', type: 'password', autocomplete: 'current-password', maxlength: 200, value: firstPassword });
  const next = h('input', { id: 'next', type: 'password', autocomplete: 'new-password', maxlength: 200 });
  const again = h('input', { id: 'again', type: 'password', autocomplete: 'new-password', maxlength: 200 });
  const error = h('p.error', { role: 'alert' });
  const submit = h('button.primary.wide', { type: 'submit' }, 'Save new password');
  return h('div', h('h1', first ? 'Choose your own password' : 'Change password'), h('p', 'Use 8 or more letters and numbers. Do not share it. It protects the people you care for.'),
    h('form', { onsubmit: (e) => {
      e.preventDefault();
      error.textContent = '';
      if (next.value !== again.value) { error.textContent = 'The two new passwords are not the same.'; return; }
      busy(submit, async () => {
        try { await api('POST', 'password', { current: now.value, next: next.value }); } catch (x) { error.textContent = x.friendly || 'Not saved. Try again.'; return; }
        await store.changeLock(u.username, now.value, next.value);
        await store.setMe({ user: { ...u, mustChange: false } });
        firstPassword = '';
        toast('New password saved');
        replace('');
        syncNow();
      });
    } }, !(first && firstPassword) && h('div.field', h('label', { for: 'now' }, first ? 'Temporary password' : 'Password now'), now), h('div.field', h('label', { for: 'next' }, 'New password'), next), h('div.field', h('label', { for: 'again' }, 'New password again'), again), error, submit));
}

function moreView() {
  const { me } = store;
  const bad = store.unsent().filter((r) => r.error);
  const n = store.unsentCount();
  const field = me.user.role !== 'admin';
  return h('div', h('h1', me.user.name), h('p.lead', [me.user.community, me.user.district, me.user.county].filter(Boolean).join(', ')),
    field && h('section', h('h2', 'Sending records'),
      h('p', n ? `${n} ${n === 1 ? 'record is' : 'records are'} waiting to be sent. They are safe on this phone.` : 'All records are sent.', ' ', me.lastSync ? `Last sync: ${new Date(me.lastSync).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Not synced yet.'),
      status.message && h('p.error', status.message),
      me.clockOff && h('p.result.watch', 'The date or time on this phone looks wrong. Fix it in the phone settings, so follow-up dates are right.'),
      bad.length > 0 && h('div.list', bad.map((r) => h('a.row', { href: `#/${r.type === 'household' ? 'household' : r.type === 'patient' ? 'person' : 'record'}/${r.id}` }, h('span.row-main', h('strong', 'Needs a fix'), h('span.sub', r.error)), icon('chev')))),
      button('primary.wide', 'Sync now', (e) => busy(e.currentTarget, async () => { await syncNow(); toast(status.state === 'idle' ? 'All records are sent' : status.message, status.state !== 'idle'); }), 'sync')),
    me.supervisor && h('section', h('h2', 'My supervisor'), h('p', me.supervisor.name), me.supervisor.phone && h('a.btn', { href: `tel:${me.supervisor.phone}` }, icon('phone'), 'Call')),
    me.user.role === 'supervisor' && h('section', h('h2', 'Team work'), h('div.btns', linkButton('', 'Give a task', 'task/new', 'log'), linkButton('', 'Health talks', 'talks', 'talk'))),
    h('section', h('h2', 'Privacy'), h('p', 'Records on this phone are locked with your password. The app locks after 5 minutes without use. Talk about a patient only with people who care for them. If you lose this phone, call your supervisor right away.'),
      h('div.btns', button('primary', 'Lock now', () => signOutLock(), 'lock'), linkButton('', 'Change password', 'password')),
      button('', 'Remove my data from this phone', (e) => {
        if (store.unsentCount()) { toast('Some records are not sent yet. Sync first.', true); return; }
        if (!confirm('Remove all records from this phone? They stay on the server. The next login needs network.')) return;
        busy(e.currentTarget, async () => { const { username, id } = me.user; await api('POST', 'logout').catch(() => {}); stopSync(); await store.wipe(username, id); loginView('Data removed from this phone.'); });
      })));
}

// ---- Events ----
window.addEventListener('hashchange', () => { if (location.hash !== lastHash) { lastHash = location.hash; if (store.me) draw(); } });
document.addEventListener('redraw', () => draw(true));
document.addEventListener('account-off', async () => {
  if (!store.me) return;
  const { username, id } = store.me.user;
  stopSync();
  await store.wipe(username, id);
  loginView('This account is turned off. Call your supervisor.');
});
let barTimer;
onStatus(() => { clearTimeout(barTimer); barTimer = setTimeout(bars, 50); });
let seen = 0;
store.onChange(() => {
  clearTimeout(seen);
  seen = setTimeout(() => {
    // Admin pages hold no phone records, and one shows a password only once: never redraw them.
    if (!store.me || !main || store.me.user.role === 'admin') return;
    bars();
    const busyTyping = main.querySelector('form, textarea') || /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
    // New records arrived: refresh lists, but never a page someone is filling in, or a server report.
    if (!busyTyping && !(current().path === '' && store.me.user.role !== 'chw')) draw(true);
  }, 300);
});

for (const e of ['pointerdown', 'keydown', 'scroll']) window.addEventListener(e, () => { lastTouch = Date.now(); }, { passive: true });
const checkLock = () => { if (store.me && Date.now() - lastTouch > LOCK_MS) signOutLock('Locked to protect patients. Enter your password.'); };
setInterval(checkLock, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkLock(); });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    const offer = () => {
      if (!reg.waiting || !navigator.serviceWorker.controller) return;
      const bar = document.getElementById('update');
      bar.replaceChildren('A new version is ready. ', button('', 'Update', () => { reg.waiting.postMessage('update'); }));
      bar.hidden = false;
    };
    offer();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', offer); });
  }).catch(() => {});
  let had = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); had = true; });
}
lastHash = location.hash;
loginView();
