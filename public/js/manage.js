// Pages for supervisors and admins: totals, team, accounts, talks, activity log.
import * as store from './store.js';
import { h, icon, button, linkButton, row, empty, tag, toast, replace, busy } from './dom.js';
import { api } from './sync.js';
import { alerts, alertRow } from './care.js';
import { COUNTIES, priorityLabel, optionLabel } from '../shared/schema.js';
import { today, addDays, niceDate, uuid, daysBetween } from '../shared/util.js';

const redraw = () => document.dispatchEvent(new CustomEvent('redraw'));
const isAdmin = () => store.me.user.role === 'admin';
const ago = (iso) => { if (!iso) return 'Never'; const n = daysBetween(iso.slice(0, 10), new Date().toISOString().slice(0, 10)); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`; };
const quiet = (iso) => !iso || daysBetween(iso.slice(0, 10), new Date().toISOString().slice(0, 10)) > 7;
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : 'None yet');
const num = (n) => Number(n || 0).toLocaleString('en-US');

// ---- Dashboard ----
const filter = { days: 28, county: '', chw: '' };

export async function dashboardView() {
  const to = today();
  const from = addDays(to, 1 - filter.days);
  const query = `from=${from}&to=${to}&county=${encodeURIComponent(filter.county)}&chw=${filter.chw}`;
  let r;
  let saved = '';
  try {
    r = await api('GET', `report?${query}`);
    await store.kvSet('report', { query, r, at: new Date().toISOString() });
  } catch (e) {
    const old = await store.kvGet('report');
    if (e.code !== 'offline' || !old) return h('div', h('h1', 'Dashboard'), empty(e.friendly, button('primary', 'Try again', redraw)));
    r = old.r;
    saved = `No network. These numbers are from ${ago(old.at).toLowerCase()} (${niceDate(r.from)} to ${niceDate(r.to)}).`;
  }
  const t = r.totals;
  const pick = (key, label, options) => h('label.filter', label, h('select', { onchange: (e) => { filter[key] = key === 'days' ? Number(e.target.value) : e.target.value; if (key === 'county') filter.chw = ''; redraw(); } }, options.map(([v, l]) => h('option', { value: v, selected: String(filter[key]) === String(v) }, l))));
  const urgent = isAdmin() ? [] : teamAlerts();
  const unseen = r.priority.filter((x) => !x.seen);

  return h('div.dash', h('h1', isAdmin() ? 'All health workers' : 'My team'), saved && h('p.notice', saved),
    h('div.filters', pick('days', 'Time', [[7, 'Last 7 days'], [28, 'Last 4 weeks'], [84, 'Last 12 weeks'], [364, 'Last year']]),
      isAdmin() && pick('county', 'County', [['', 'All counties'], ...r.choices.counties.map((c) => [c, c])]),
      pick('chw', 'Health worker', [['', 'Everyone'], ...r.choices.workers.filter((w) => !filter.county || w.county === filter.county).map((w) => [w.id, w.name])])),
    (urgent.length > 0 || unseen.length > 0) && h('div.result.urgent', h('strong', icon('alert'), urgent.length ? `${urgent.length} urgent ${urgent.length === 1 ? 'report needs' : 'reports need'} your answer` : `${unseen.length} disease ${unseen.length === 1 ? 'alert has' : 'alerts have'} no answer yet`), !isAdmin() && linkButton('', 'Open alerts', 'alerts')),
    h('section', h('h2', 'Work done'), tiles([
      ['Visits', num(t.visits), `${pct(t.met, t.visits)} met the person`], ['Sick people seen', num(t.cases), `${num(t.urgent)} with danger signs`],
      ['Referrals', num(t.referrals), `${num(t.openReferrals)} waiting to hear`], ['Health talks', num(t.talks), `${num(t.listeners)} listeners`]])),
    columns('Visits each week', r.weeks.map((w) => ({ label: niceDate(w.start).replace(/ \d{4}$/, ''), long: `${niceDate(w.start)} to ${niceDate(w.end)}`, n: w.n }))),
    h('section', h('h2', 'Mothers and children'), tiles([
      ['Pregnant now', num(t.pregnant), ''], ['Births', num(t.births), `${pct(t.facilityBirths, t.births)} at a facility`],
      ['Children under 5', num(t.under5), ''], ['Malnutrition now', num(t.muacRed + t.muacYellow), `${num(t.muacRed)} severe`]])),
    bars('Sick people by sign', [['malaria', 'Malaria'], ['pneumonia', 'Pneumonia sign'], ['diarrhoea', 'Diarrhoea'], ['malnutrition', 'Malnutrition'], ['fever', 'Fever, no positive test'], ['cough', 'Cough or cold'], ['other', 'Other']].map(([k, l]) => ({ label: l, n: r.classes[k] || 0 })), 'One person can have more than one sign.'),
    bars('What happened to referrals', ['sent', 'arrived', 'treated', 'notgone', 'died'].map((k) => ({ label: optionLabel('referral', 'status', k), n: r.referralStatus[k] || 0 }))),
    h('section', h('h2', 'Diseases to watch'), r.priority.length ? h('div.scroll', h('table', h('thead', h('tr', ['Date', 'Sign', 'Place', 'Sick', 'Dead', 'Seen by supervisor'].map((x, i) => h(i === 3 || i === 4 ? 'th.n' : 'th', x)))),
      h('tbody', r.priority.map((e) => h('tr', h('td', niceDate(e.day)), h('td', priorityLabel(e.priority)), h('td', [e.community, isAdmin() && e.county].filter(Boolean).join(', ')), h('td.n', e.sick ?? ''), h('td.n', e.dead ?? ''), h('td', e.seen ? 'Yes' : tag('urgent', 'Not yet'))))))) : h('p', 'No alerts in this time.')),
    h('section', h('h2', 'Health workers'), h('p', `${num(t.households)} households and ${num(t.patients)} people registered.`),
      r.workers.length ? h('div.scroll', h('table', h('thead', h('tr', ['Name', 'Community', 'Households', 'Visits', 'Sick seen', 'Referrals waiting', 'Late', 'Last sync'].map((x, i) => h(i > 1 && i < 7 ? 'th.n' : 'th', x)))),
        h('tbody', r.workers.map((w) => h('tr', h('td', isAdmin() ? w.name : h('a', { href: `#/worker/${w.id}` }, w.name)), h('td', [w.community, isAdmin() && w.county].filter(Boolean).join(', ')), h('td.n', num(w.households)), h('td.n', num(w.visits)), h('td.n', num(w.cases)), h('td.n', num(w.openReferrals)), h('td.n', num(w.lateReferrals)), h('td', ago(w.lastSync), w.active && quiet(w.lastSync) && [' ', tag('late', 'Quiet')])))))) : empty(isAdmin() ? 'No health workers yet.' : 'No health workers are on your team yet. Ask the admin to add them.')),
    h('div.btns.noprint', button('', 'Save as spreadsheet', () => download(r)), button('', 'Print', () => window.print())));
}

const tiles = (list) => h('dl.tiles', list.map(([label, value, note]) => h('div', h('dt', label), h('dd', h('strong', value), note && h('span', note)))));

const tableOf = (label, items) => h('details', h('summary', 'Show as table'), h('table', h('tbody', items.map((i) => h('tr', h('td', i.long || i.label), h('td.n', num(i.n)))))));

function bars(title, items, note) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return h('section', h('h2', title), note && h('p.hint', note), items.some((i) => i.n) ? h('div.bars', items.map((i) => h('div.bar', { title: `${i.label}: ${num(i.n)}` }, h('span.bar-label', i.label), h('span.bar-track', h('span.bar-fill', { style: { width: `${(100 * i.n) / max}%` } }), h('span.bar-n', num(i.n)))))) : h('p', 'Nothing recorded in this time.'));
}

function columns(title, items) {
  const max = Math.max(1, ...items.map((i) => i.n));
  const tip = h('p.tip', { 'aria-live': 'polite' }, 'Tap a bar to see its number.');
  const peak = items.findIndex((i) => i.n === max);
  const every = Math.ceil(items.length / 6);
  return h('section', h('h2', title), items.some((i) => i.n) ? [h('div.cols', items.map((i, x) => {
    const say = () => { tip.textContent = `${i.long}: ${num(i.n)} visits`; };
    return h('button.col', { type: 'button', 'aria-label': `${i.long}: ${i.n} visits`, onclick: say, onmouseenter: say, onfocus: say },
      h('span.col-area', h('span.col-n', x === peak || x === items.length - 1 ? num(i.n) : ''), h('span.col-fill', { style: { height: `${(120 * i.n) / max}px` } })), h('span.col-label', (items.length - 1 - x) % every === 0 ? i.label : ''));
  })), tip, tableOf(title, items)] : h('p', 'No visits in this time.'));
}

function download(r) {
  // A cell that starts like a formula could run in Excel, so it gets a quote mark in front.
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const lines = [['Community health report', r.from, r.to], [], ['Total', 'Number'], ...Object.entries(r.totals), [],
    ['Health worker', 'County', 'Community', 'Households', 'Visits', 'Sick seen', 'Referrals waiting', 'Referrals late', 'Last sync'],
    ...r.workers.map((w) => [w.name, w.county, w.community, w.households, w.visits, w.cases, w.openReferrals, w.lateReferrals, w.lastSync || '']), [],
    ['Alert date', 'Sign', 'County', 'Community', 'Sick', 'Dead', 'Seen'], ...r.priority.map((e) => [e.day, priorityLabel(e.priority), e.county, e.community, e.sick, e.dead, e.seen ? 'yes' : 'no'])];
  const a = h('a', { href: URL.createObjectURL(new Blob([`\ufeff${lines.map((l) => l.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' })), download: `chw-report-${r.from}-to-${r.to}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---- Team (supervisor) ----
export function teamAlerts() {
  return [...store.list('case', (d) => !d.ackAt && (d.priority || d.level === 'urgent')), ...store.list('event', (d) => !d.ackAt)].sort((a, b) => (a.data.date < b.data.date ? 1 : -1));
}
const workerName = (id) => ((store.me.team || []).find((w) => w.id === id) || {}).name || '';

export function alertsView() {
  const reports = teamAlerts();
  const late = alerts().filter((a) => a.level !== 'due');
  return h('div', h('h1', 'Alerts'),
    h('section', h('h2', 'Urgent reports to answer'), reports.length ? h('div.list', reports.slice(0, 100).map((r) => {
      const p = store.get(r.data.patientId);
      return row(`record/${r.id}`, r.data.priority ? priorityLabel(r.data.priority) : 'Danger signs', [p ? p.data.name : r.data.community, niceDate(r.data.date), workerName(r.ownerId)].filter(Boolean).join(' · '), tag('urgent'));
    })) : empty('No urgent reports are waiting.')),
    h('section', h('h2', 'Late follow-ups in your team'), late.length ? h('div.list', late.slice(0, 100).map((a) => alertRow(a, workerName(a.ownerId)))) : empty('No follow-ups are late.')));
}

export function workerView(id) {
  const w = (store.me.team || []).find((x) => x.id === id);
  if (!w) return empty('This person is not on your team.');
  const theirs = alerts().filter((a) => a.ownerId === id && a.level !== 'due');
  const tasks = store.list('task', (d, r) => r.ownerId === id).sort((a, b) => (a.data.date < b.data.date ? 1 : -1));
  const n = (t) => store.list(t, (d, r) => r.ownerId === id).length;
  return h('div', h('h1', w.name), h('p.lead', [w.community, w.district, `Last sync: ${ago(w.lastSync).toLowerCase()}`, !w.active && 'Account is off'].filter(Boolean).join(' · ')),
    h('div.btns', w.phone && h('a.btn.primary', { href: `tel:${w.phone}` }, icon('phone'), 'Call'), w.active && linkButton('', 'Give a task', `task/new?worker=${id}`, 'log')),
    tiles([['Households', num(n('household')), ''], ['People', num(n('patient')), '']]),
    h('section', h('h2', 'Late follow-ups'), theirs.length ? h('div.list', theirs.slice(0, 50).map((a) => alertRow(a))) : empty('Nothing is late.')),
    h('section', h('h2', 'Tasks'), tasks.length ? h('div.list', tasks.slice(0, 30).map((t) => row(`record/${t.id}`, t.data.text, `By ${niceDate(t.data.date)}`, t.data.done ? tag('ok', 'Done') : tag('due', 'Not done')))) : empty('No tasks yet.')));
}

// ---- Accounts (admin) ----
const ROLES = { chw: 'Health worker', supervisor: 'Supervisor', admin: 'Admin' };
let userSearch = '';
export async function usersView() {
  const { users } = await api('GET', 'users');
  const box = h('div');
  const draw = () => {
    const q = userSearch.toLowerCase();
    const hit = users.filter((u) => `${u.name} ${u.username} ${u.county} ${u.community} ${ROLES[u.role]}`.toLowerCase().includes(q));
    box.replaceChildren(hit.length ? h('div.list', hit.slice(0, 200).map((u) => row(`user/${u.id}`, u.name, [ROLES[u.role], u.community, u.county].filter(Boolean).join(' · '), !u.active && tag('late', 'Off')))) : empty('No match.'));
  };
  draw();
  const input = h('input', { type: 'search', placeholder: 'Name, role or place', 'aria-label': 'Search', value: userSearch, oninput: () => { userSearch = input.value; draw(); } });
  return h('div', h('h1', 'Accounts'), h('div.btns', linkButton('primary', 'Add account', 'user/new', 'plus')), h('div.searchbar', input), box);
}

export async function userForm(id) {
  const { users } = await api('GET', 'users');
  const old = users.find((u) => u.id === id);
  if (id && !old) return empty('Person not found.');
  const u = old || { role: 'chw', active: true };
  const field = (name, label, props) => h('div.field', h('label', { for: name }, label), h('input', { id: name, name, maxlength: 80, value: u[name] || '', autocapitalize: name === 'username' ? 'none' : undefined, ...props }));
  const select = (name, label, options, now) => h('div.field', h('label', { for: name }, label), h('select', { id: name, name }, options.map(([v, l]) => h('option', { value: v, selected: v === (now || '') }, l))));
  const boss = select('supervisorId', 'Supervisor', [['', 'None yet'], ...users.filter((x) => x.role === 'supervisor' && (x.active || x.id === u.supervisorId)).map((x) => [x.id, x.name])], u.supervisorId);
  const role = select('role', 'Role', Object.entries(ROLES), u.role);
  const sync = () => { boss.hidden = role.querySelector('select').value !== 'chw'; };
  role.addEventListener('change', sync);
  sync();
  const submit = h('button.primary.wide', { type: 'submit' }, old ? 'Save changes' : 'Add account');
  const form = h('form', { autocomplete: 'off', onsubmit: (e) => {
    e.preventDefault();
    busy(submit, async () => {
      const body = Object.fromEntries([...form.elements].filter((x) => x.name).map((x) => [x.name, x.value]));
      if (old) { await api('PATCH', `users/${id}`, body); toast('Account saved'); replace('users'); return; }
      const r = await api('POST', 'users', body);
      page.replaceChildren(passwordCard(r.user, r.password));
    });
  } }, field('name', 'Full name'), field('username', 'Username', { spellcheck: 'false' }), role, field('phone', 'Phone number', { type: 'tel' }),
  select('county', 'County', [['', 'Choose one'], ...COUNTIES.map((c) => [c, c])], u.county), field('district', 'District'), field('community', 'Town or village'), boss, submit);
  const page = h('div', h('h1', old ? u.name : 'Add account'), old && h('p.lead', `Last sync: ${ago(u.lastSync).toLowerCase()}`), form, old && accountActions(old, users, () => page));
  return page;
}

const passwordCard = (u, password) => h('div', h('h1', 'Temporary password'), h('p', `Give this to ${u.name} in person or by phone. It is shown only once. They choose a new password when they log in.`),
  h('dl.facts', h('div', h('dt', 'Username'), h('dd', u.username)), h('div', h('dt', 'Password'), h('dd.code', password))), linkButton('primary.wide', 'Done', 'users'));

function accountActions(u, users, page) {
  const self = u.id === store.me.user.id;
  const others = users.filter((x) => x.role === 'chw' && x.active && x.id !== u.id);
  const to = h('select', { id: 'to' }, h('option', { value: '' }, 'Choose one'), others.map((x) => h('option', { value: x.id }, `${x.name} (${x.community || 'no place'})`)));
  return h('section', h('h2', 'Account actions'), h('div.btns',
    button('', 'New temporary password', (e) => { if (confirm(`Make a new password for ${u.name}? They must log in again with network.`)) busy(e.currentTarget, async () => { const r = await api('POST', `users/${u.id}/reset`, {}); page().replaceChildren(passwordCard(u, r.password)); }); }, 'lock'),
    !self && button(u.active ? 'red' : '', u.active ? 'Turn account off' : 'Turn account on', (e) => {
      if (u.active && !confirm(`Turn off ${u.name}'s account? Their phone erases its records the next time it connects. Records not yet sent are lost.`)) return;
      busy(e.currentTarget, async () => { await api('PATCH', `users/${u.id}`, { active: !u.active }); toast(u.active ? 'Account is off' : 'Account is on'); redraw(); });
    })),
  u.role === 'chw' && !u.active && h('div', h('h2', 'Hand over their households'), h('p', 'All their households, patients and records move to another health worker.'), h('div.field', h('label', { for: 'to' }, 'Who takes over?'), to),
    button('', 'Hand over', (e) => {
      if (!to.value) { toast('Choose who takes over.', true); return; }
      if (confirm(`Move all records from ${u.name} to ${to.selectedOptions[0].textContent}?`)) busy(e.currentTarget, async () => { const r = await api('POST', `users/${u.id}/handover`, { to: to.value }); toast(`${r.moved} records moved`); });
    })));
}

// ---- Health talks (admin) ----
export async function adminTalks() {
  const { messages } = await api('GET', 'messages');
  return h('div', h('h1', 'Health talks'), h('p', 'Every phone gets changes at its next sync.'), h('div.btns', linkButton('primary', 'Add talk', 'edit-talk/new', 'plus')),
    h('div.list', messages.map((m) => row(`edit-talk/${m.id}`, m.title, m.topic, !m.active && tag('late', 'Hidden')))));
}
export async function adminTalk(id) {
  const m = id === 'new' ? { id: uuid(), title: '', topic: '', points: [], active: true } : (await api('GET', 'messages')).messages.find((x) => x.id === id);
  if (!m) return empty('Talk not found.');
  const title = h('input', { id: 'title', maxlength: 100, value: m.title });
  const topic = h('input', { id: 'topic', maxlength: 40, value: m.topic });
  const points = h('textarea', { id: 'points', rows: 10, value: m.points.join('\n') });
  const active = h('input', { type: 'checkbox', checked: m.active });
  const submit = h('button.primary.wide', { type: 'submit' }, 'Save talk');
  return h('div', h('h1', id === 'new' ? 'Add talk' : 'Change talk'), h('form', { onsubmit: (e) => {
    e.preventDefault();
    busy(submit, async () => { await api('PUT', `messages/${m.id}`, { title: title.value, topic: topic.value, points: points.value.split('\n').map((x) => x.trim()).filter(Boolean), active: active.checked }); toast('Talk saved'); replace('talks'); });
  } }, h('div.field', h('label', { for: 'title' }, 'Title'), title), h('div.field', h('label', { for: 'topic' }, 'Topic'), topic),
  h('div.field', h('label', { for: 'points' }, 'Messages'), h('p.hint', 'One short message on each line.'), points), h('div.field', h('label.chip.block', active, h('span', 'Show on phones'))), submit));
}

// ---- Activity log (admin) ----
const ACTIONS = { login: 'Logged in', login_failed: 'Login failed', password_changed: 'Changed password', records_download: 'Downloaded records to a phone', photo_view: 'Opened a photo', user_added: 'Added account', user_changed: 'Changed account', user_turned_off: 'Turned account off', user_turned_on: 'Turned account on', password_reset: 'Made new password', handover: 'Handed over records', message_saved: 'Saved a health talk', admin_created_on_server: 'Admin created on server' };
export async function auditView() {
  const body = h('tbody');
  const more = button('wide', 'Show older', () => busy(more, load));
  let before = '';
  async function load() {
    const { entries } = await api('GET', `audit${before ? `?before=${before}` : ''}`);
    body.append(...entries.map((e) => h('tr', h('td', new Date(e.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })), h('td', e.name || 'Unknown'), h('td', ACTIONS[e.action] || e.action), h('td', e.detail))));
    if (entries.length) before = entries[entries.length - 1].id;
    more.hidden = entries.length < 100;
  }
  await load();
  return h('div', h('h1', 'Activity log'), h('div.scroll', h('table', h('thead', h('tr', ['Time', 'Who', 'What', 'Detail'].map((x) => h('th', x)))), body)), more);
}
