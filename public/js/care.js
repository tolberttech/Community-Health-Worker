// Pages for the daily work: today's list, households, people, visits, sick people, referrals, talks.
import * as store from './store.js';
import { h, icon, link, button, linkButton, row, empty, tag, toast, go, replace, busy } from './dom.js';
import { formView, photoImg } from './form.js';
import { TYPES, fieldOf, optionLabel, priorityLabel, PRIORITY } from '../shared/schema.js';
import { assess, buildAlerts, dueDate, weeksPregnant, nextAnc, vaccinesDue, RULES } from '../shared/clinical.js';
import { today, monthsBetween, ageText, niceDate, daysBetween } from '../shared/util.js';
import { syncSoon } from './sync.js';

export const isChw = () => store.me.user.role === 'chw';
const age = (p, day = today()) => (p && p.data.dob ? monthsBetween(p.data.dob, day) : null);
const alive = (d) => (d.status || 'active') === 'active';
const byDate = (a, b) => (a.data.date < b.data.date ? 1 : a.data.date > b.data.date ? -1 : b.order - a.order || 0);
const activePregnancy = (pid) => store.list('pregnancy', (d) => d.patientId === pid && (d.status || 'active') === 'active')[0];
const shortCode = (id) => id.slice(0, 6).toUpperCase();
const missing = () => empty('This record is not on this phone.', linkButton('', 'Go to first page', ''));

async function save(type, patch, id, ownerId) {
  const r = await store.save(type, patch, id, ownerId);
  syncSoon();
  return r;
}

let cache = { version: -1 };
export function alerts() {
  const day = today();
  if (cache.version !== store.version || cache.day !== day) cache = { version: store.version, day, list: buildAlerts(store.everything(), day) };
  return cache.list;
}

export function alertPath(a) {
  const x = a.action;
  if (!isChw()) return x.kind === 'task' ? `record/${x.id}` : x.kind === 'referral' ? `record/${x.id}` : `person/${a.patientId}`;
  if (x.kind === 'visit') return `person/${a.patientId}/visit/${x.visit}${x.caseId ? `?case=${x.caseId}` : x.pregnancyId ? `?preg=${x.pregnancyId}` : ''}`;
  if (x.kind === 'refer') return `person/${a.patientId}/refer?case=${x.caseId}`;
  return `record/${x.id}`;
}
export function alertRow(a, extra) {
  const late = daysBetween(a.due, today());
  const when = late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} ago` : late === 0 ? 'Today' : late === -1 ? 'Tomorrow' : niceDate(a.due);
  return row(alertPath(a), a.who || a.title, [a.who && h('span.what', a.title), [a.detail, a.place, extra].filter(Boolean).join(' · ')], h('span.side', tag(a.level), h('span.when', when)));
}

// ---- Today ----
export function todayView() {
  const all = alerts();
  const now = all.filter((a) => a.due <= today());
  const next = all.filter((a) => a.due > today());
  const u = store.me.user;
  return h('div',
    h('section.hello', h('h1', `Hello, ${u.name.split(' ')[0]}`),
      h('p', now.length ? h('span', h('strong.big', now.length), now.length === 1 ? ' person or task needs you today' : ' people or tasks need you today') : 'No follow-ups are due today.')),
    h('nav.actions', { 'aria-label': 'New record' },
      linkButton('tile', 'Sick person', 'people?for=case', 'sick'),
      linkButton('tile', 'Home visit', 'people?for=visit', 'home'),
      linkButton('tile', 'New household', 'household/new', 'plus'),
      linkButton('tile.red', 'Community alert', 'event/new', 'alert')),
    h('section', h('h2', 'To do now'),
      now.length ? h('div.list', now.slice(0, 60).map((a) => alertRow(a))) : empty('Nothing is waiting. Visit a household or give a health talk.')),
    next.length > 0 && h('section', h('h2', 'In the next 7 days'), h('div.list', next.slice(0, 40).map((a) => alertRow(a)))));
}

// ---- People and households ----
const search = { text: '', tab: 'people', limit: 40 };
export function peopleView(q) {
  const purpose = q.get('for');
  const target = (p) => (purpose === 'case' ? `person/${p.id}/case` : purpose === 'visit' ? `person/${p.id}/visit/routine` : `person/${p.id}`);
  const heading = purpose === 'case' ? 'Who is sick?' : purpose === 'visit' ? 'Who are you visiting?' : 'People';
  const results = h('div');
  const input = h('input', { type: 'search', placeholder: 'Name, town or phone', 'aria-label': 'Search', value: search.text, oninput: () => { search.text = input.value; search.limit = 40; draw(); } });
  const tabs = h('div.tabs');
  function draw() {
    const words = search.text.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (s) => words.every((w) => s.includes(w));
    const homes = new Map(store.list('household').map((x) => [x.id, x]));
    tabs.replaceChildren(...[['people', 'People'], ['homes', 'Households']].map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(search.tab === k), onclick: () => { search.tab = k; search.limit = 40; draw(); } }, label)));
    let found;
    let rows;
    if (search.tab === 'people') {
      found = store.list('patient').filter((p) => { const x = homes.get(p.data.householdId); return match(`${p.data.name} ${p.data.phone || ''} ${x ? `${x.data.head} ${x.data.community}` : ''}`.toLowerCase()) && (!purpose || alive(p.data)); }).sort((a, b) => a.data.name.localeCompare(b.data.name));
      rows = found.slice(0, search.limit).map((p) => { const x = homes.get(p.data.householdId); return row(target(p), p.data.name, [p.data.dob && ageText(p.data.dob, today()), p.data.sex === 'f' ? 'Female' : 'Male', x && x.data.community, !alive(p.data) && optionLabel('patient', 'status', p.data.status)].filter(Boolean).join(' · ')); });
    } else {
      const size = new Map();
      for (const p of store.list('patient', alive)) size.set(p.data.householdId, (size.get(p.data.householdId) || 0) + 1);
      found = [...homes.values()].filter((x) => match(`${x.data.head} ${x.data.community} ${x.data.phone || ''} ${x.data.landmark || ''}`.toLowerCase())).sort((a, b) => a.data.community.localeCompare(b.data.community) || a.data.head.localeCompare(b.data.head));
      rows = found.slice(0, search.limit).map((x) => row(`household/${x.id}`, x.data.head, `${x.data.community} · ${size.get(x.id) || 0} people`));
    }
    results.replaceChildren(rows.length ? h('div.list', rows) : empty(words.length ? 'No match. Check the spelling, or try the town name.' : 'No one is registered yet.'),
      ...(found.length > search.limit ? [button('wide', `Show more (${found.length - search.limit} left)`, () => { search.limit += 100; draw(); })] : []));
  }
  draw();
  return h('div', h('h1', heading), purpose && h('p', 'Choose the person. If they are not here, add their household first.'), h('div.searchbar', input), tabs, results,
    isChw() && h('div.after', linkButton('wide', 'New household', 'household/new', 'plus')));
}

export async function householdForm(id) {
  const old = id && store.get(id);
  if (id && !old) return missing();
  const last = store.list('household').sort((a, b) => b.order - a.order)[0];
  return h('div', h('h1', old ? 'Change household' : 'New household'), await formView({
    type: 'household', draft: `household:${id || 'new'}`,
    data: old ? old.data : { community: (last && last.data.community) || store.me.user.community || undefined },
    suggest: { community: [...new Set(store.list('household').map((x) => x.data.community))] },
    submit: old ? 'Save changes' : 'Save household',
    onSave: async (data, patch) => {
      const r = await save('household', old ? patch : { ...data, date: today() }, id);
      toast('Household saved on this phone');
      replace(`household/${r.id}`);
    },
  }));
}

const mapLink = (g) => h('a.btn', { href: `geo:${g.lat},${g.lng}?q=${g.lat},${g.lng}` }, icon('pin'), 'Open in map');

export function householdView(id) {
  const x = store.get(id);
  if (!x) return missing();
  const people = store.list('patient', (d) => d.householdId === id).sort((a, b) => (a.data.dob || '') < (b.data.dob || '') ? -1 : 1);
  const visits = store.list('visit', (d) => d.householdId === id && !d.patientId).sort(byDate);
  return h('div', h('h1', x.data.head), h('p.lead', [x.data.community, x.data.landmark].filter(Boolean).join(' · ')), problem(x),
    h('div.btns', isChw() && linkButton('primary', 'Add person', `household/${id}/person`, 'plus'), isChw() && linkButton('', 'Household visit', `household/${id}/visit`, 'home'),
      x.data.phone && h('a.btn', { href: `tel:${x.data.phone}` }, icon('phone'), 'Call'), x.data.gps && mapLink(x.data.gps)),
    h('section', h('h2', 'People in this household'), people.length
      ? h('div.list', people.map((p) => row(`person/${p.id}`, p.data.name, [ageText(p.data.dob, today()), p.data.sex === 'f' ? 'Female' : 'Male', !alive(p.data) && optionLabel('patient', 'status', p.data.status)].filter(Boolean).join(' · '), activePregnancy(p.id) && tag('due', 'Pregnant'))))
      : empty('No people yet. Add everyone who lives here.')),
    visits.length > 0 && h('section', h('h2', 'Household visits'), h('div.list', visits.map((v) => row(`record/${v.id}`, niceDate(v.data.date), v.data.notes)))),
    h('section', h('h2', 'About this home'), facts(x, ['head', 'community', 'landmark', 'consent']), isChw() && editButtons(x, `household/${id}/edit`)));
}

export async function personForm(householdId, id, q) {
  const old = id && store.get(id);
  if (id && !old) return missing();
  const home = store.get(old ? old.data.householdId : householdId);
  const preg = q && q.get('birth') && store.get(q.get('birth'));
  const given = preg ? { dob: preg.data.deliveryDate, dobEstimated: false, motherId: preg.data.patientId } : {};
  return h('div', h('h1', old ? 'Change person' : preg ? 'Register the new baby' : 'Add person'), home && h('p.lead', `Household of ${home.data.head}`), await formView({
    type: 'patient', draft: `person:${id || householdId}`, skip: old ? [] : ['status'],
    data: old ? old.data : { householdId, ...given }, submit: old ? 'Save changes' : 'Save person',
    onSave: async (data, patch) => {
      const r = await save('patient', old ? patch : { ...data, status: 'active', date: today() }, id);
      toast('Person saved on this phone');
      replace(`person/${r.id}`);
    },
  }));
}

export function personView(id) {
  const p = store.get(id);
  if (!p) return missing();
  const d = p.data;
  const home = store.get(d.householdId);
  const months = age(p);
  const preg = activePregnancy(id);
  const lastBirth = store.list('pregnancy', (x) => x.patientId === id && x.status === 'delivered').sort((a, b) => (a.data.deliveryDate < b.data.deliveryDate ? 1 : -1))[0];
  const postnatal = lastBirth && daysBetween(lastBirth.data.deliveryDate, today()) <= 56;
  const history = ['visit', 'case', 'referral', 'pregnancy'].flatMap((t) => store.list(t, (x) => x.patientId === id)).sort(byDate);
  const vaccines = store.list('visit', (x) => x.patientId === id).flatMap((v) => v.data.vaccines || []);
  const due = months !== null && months < 60 && d.dob ? vaccinesDue(d.dob, vaccines, today()) : null;
  const mine = alerts().filter((a) => a.patientId === id);
  const act = isChw() && alive(d);
  const fertile = d.sex === 'f' && months >= 120 && months < 660;
  const mother = d.motherId && store.get(d.motherId);
  return h('div', h('h1', d.name),
    h('p.lead', [`${ageText(d.dob, today())}${d.dobEstimated ? ' (about)' : ''}`, d.sex === 'f' ? 'Female' : 'Male', !alive(d) && optionLabel('patient', 'status', d.status)].filter(Boolean).join(' · ')),
    home && h('p', link(`household/${home.id}`, `Household of ${home.data.head}, ${home.data.community}`)),
    mother && h('p', 'Mother: ', link(`person/${mother.id}`, mother.data.name)), problem(p),
    act && h('div.btns',
      linkButton('primary', 'Sick today', `person/${id}/case`, 'sick'),
      preg ? linkButton('', 'Pregnancy visit', `person/${id}/visit/anc?preg=${preg.id}`, 'mother')
        : postnatal ? linkButton('', 'After-birth visit', `person/${id}/visit/pnc?preg=${lastBirth.id}`, 'mother')
          : months !== null && months < 60 ? linkButton('', 'Child health visit', `person/${id}/visit/child`, 'child') : linkButton('', 'Home visit', `person/${id}/visit/routine`, 'home'),
      linkButton('', 'Refer', `person/${id}/refer`, 'refer'),
      fertile && !preg && linkButton('', 'Record pregnancy', `person/${id}/pregnancy`, 'mother')),
    !isChw() && alive(d) && h('div.btns', linkButton('', 'Give a task', `task/new?worker=${p.ownerId}&patient=${id}`, 'log')),
    mine.length > 0 && h('section', h('h2', 'Needs follow-up'), h('div.list', mine.map((a) => { const r = { ...a, who: '' }; return alertRow(r); }))),
    preg && h('section', h('h2', 'Pregnancy'), pregnancyFacts(preg), h('div.btns', linkButton('', 'Open pregnancy', `record/${preg.id}`), act && linkButton('', 'Record birth', `pregnancy/${preg.id}/birth`))),
    months !== null && months < 60 && h('section', h('h2', 'Vaccines'), h('p', due && !vaccines.length && months >= 2 ? 'No vaccine card seen yet. Check the card at the next child health visit.' : due ? `Due: ${due.labels.join(', ')}. The clinic decides what to give.` : vaccines.length ? 'No vaccine is due now.' : 'No vaccine is due at this age.')),
    h('section', h('h2', 'History'), history.length ? h('div.list', history.map(historyRow)) : empty('No visits yet.')),
    h('section', h('h2', 'About this person'), facts(p, ['name', 'sex', 'dob', 'status']), isChw() && editButtons(p, `person/${id}/edit`)));
}

function historyRow(r) {
  const d = r.data;
  const when = niceDate(d.date);
  if (r.type === 'visit') return row(`record/${r.id}`, optionLabel('visit', 'kind', d.kind), [when, d.found !== 'yes' && optionLabel('visit', 'found', d.found), d.muac && `arm tape ${d.muac} mm`].filter(Boolean).join(' · '), d.level && d.level !== 'ok' && tag(d.level));
  if (r.type === 'case') return row(`record/${r.id}`, `Sick: ${(d.symptoms || []).map((s) => optionLabel('case', 'symptoms', s)).join(', ')}`, when, d.level !== 'ok' && tag(d.level));
  if (r.type === 'referral') return row(`record/${r.id}`, `Referred to ${d.facility}`, `${when} · ${optionLabel('referral', 'status', d.status || 'sent')}`);
  return row(`record/${r.id}`, 'Pregnancy', `Registered ${when}`);
}

// ---- Forms about a person ----
const assessNote = (months) => (d) => {
  const a = assess(d, months);
  if (a.level === 'ok') return null;
  return h(`div.result.${a.level}`, h('strong', icon('alert'), a.level === 'urgent' ? 'Danger sign. Refer now.' : 'Needs care and follow-up.'), h('ul', a.reasons.map((r) => h('li', r))));
};
const context = (p) => (d) => ({ ageMonths: age(p, d.date || today()), pregnant: Boolean(activePregnancy(p.id)) });

async function afterVisit(p, r) {
  const d = r.data;
  if (d.caseId && d.kind === 'followup') {
    if (d.condition === 'better') await save('case', { status: 'recovered' }, d.caseId);
    if (d.condition === 'died') { await save('case', { status: 'died' }, d.caseId); await save('patient', { status: 'died' }, p.id); }
  }
}

export async function visitForm({ patientId, householdId, kind, q, id }) {
  const old = id && store.get(id);
  const p = store.get(old ? old.data.patientId : patientId);
  const home = store.get(old ? old.data.householdId : householdId || (p && p.data.householdId));
  if ((!p && !home) || (id && !old)) return missing();
  const base = old ? old.data : { kind, householdId: home && home.id, patientId: p && p.id, pregnancyId: (q && q.get('preg')) || undefined, caseId: (q && q.get('case')) || undefined, date: today(), found: 'yes' };
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
  const note = (d) => assessNote(age(p, d.date || today()))(d);
  return h('div', h('h1', p ? optionLabel('visit', 'kind', base.kind) : 'Household visit'), h('p.lead', p ? `${p.data.name}, ${ageText(p.data.dob, today())}` : `Household of ${home.data.head}`), await formView({
    type: 'visit', draft: `visit:${id || (p || home).id}:${base.kind}:${base.caseId || ''}`, data: base, ctx: p ? context(p) : {}, note, submit: 'Save visit',
    onSave: async (data, patch) => {
      const { level } = assess(data, age(p, data.date));
      const r = await save('visit', old ? { ...patch, level } : { ...data, level }, id);
      if (p) await afterVisit(p, r);
      toast('Visit saved on this phone');
      replace(level === 'urgent' && !old ? `record/${r.id}` : p ? `person/${p.id}` : `household/${home.id}`);
    },
  }));
}

export async function caseForm({ patientId, id }) {
  const old = id && store.get(id);
  const p = store.get(old ? old.data.patientId : patientId);
  if (!p) return missing();
  return h('div', h('h1', old ? 'Change sick person record' : 'Sick person'), h('p.lead', `${p.data.name}, ${ageText(p.data.dob, today())}`), await formView({
    type: 'case', draft: `case:${id || p.id}`, data: old ? old.data : { patientId: p.id, date: today() }, ctx: context(p), note: (d) => assessNote(age(p, d.date || today()))(d), submit: 'Save',
    onSave: async (data, patch) => {
      const { level, classes } = assess(data, age(p, data.date));
      const r = await save('case', old ? { ...patch, level, classes } : { ...data, level, classes, status: 'open' }, id);
      toast('Saved on this phone');
      replace(`record/${r.id}`);
    },
  }));
}

export async function referForm({ patientId, q, id }) {
  const old = id && store.get(id);
  const p = store.get(old ? old.data.patientId : patientId);
  if (!p) return missing();
  const from = q && store.get(q.get('case') || q.get('visit'));
  const found = from && assess(from.data, age(p, from.data.date));
  const used = store.list('referral').sort((a, b) => b.order - a.order).map((r) => r.data.facility);
  const data = old ? old.data : { patientId: p.id, date: today(), ...(used[0] ? { facility: used[0] } : {}), ...(found ? { reason: found.reasons.join(', ').slice(0, 500) || undefined, urgency: found.level === 'urgent' ? 'now' : 'today' } : {}), ...(from && from.type === 'case' ? { caseId: from.id } : {}) };
  if (data.reason === undefined) delete data.reason;
  return h('div', h('h1', old ? 'Change referral' : 'Refer to health facility'), h('p.lead', `${p.data.name}, ${ageText(p.data.dob, today())}`), await formView({
    type: 'referral', draft: `refer:${id || p.id}`, data, suggest: { facility: [...new Set(used)] }, submit: 'Save referral',
    onSave: async (out, patch) => {
      const r = await save('referral', old ? patch : { ...out, status: 'sent' }, id);
      toast('Referral saved on this phone');
      replace(`record/${r.id}`);
    },
  }));
}

export async function pregnancyForm({ patientId, id }) {
  const old = id && store.get(id);
  const p = store.get(old ? old.data.patientId : patientId);
  if (!p) return missing();
  return h('div', h('h1', old ? 'Change pregnancy' : 'Record pregnancy'), h('p.lead', p.data.name), await formView({
    type: 'pregnancy', draft: `pregnancy:${id || p.id}`, data: old ? old.data : { patientId: p.id }, submit: 'Save pregnancy',
    note: (d) => (d.lmp ? h('p.result.ok', `${weeksPregnant(d.lmp, today())} weeks now. Baby expected around ${niceDate(dueDate(d.lmp))}.`) : null),
    onSave: async (out, patch) => {
      if (!old && daysBetween(out.lmp, today()) > 315) throw Object.assign(new Error(), { friendly: 'This date is more than 10 months ago. Check the last period date.' });
      const r = await save('pregnancy', old ? patch : { ...out, date: today(), status: 'active' }, id);
      toast('Pregnancy saved on this phone');
      replace(old ? `record/${r.id}` : `person/${p.id}`);
    },
  }));
}

const BIRTH = [
  { name: 'outcome', label: 'What happened?', type: 'choice', required: true, options: [{ value: 'live', label: 'Baby born alive' }, { value: 'stillbirth', label: 'Baby born dead' }, { value: 'loss', label: 'Pregnancy ended early' }] },
  { name: 'deliveryDate', label: 'Date', type: 'date', required: true, notFuture: true },
  { name: 'deliveryPlace', label: 'Where was the birth?', type: 'choice', required: true, showIf: (d) => d.outcome !== 'loss', options: [{ value: 'facility', label: 'Health facility' }, { value: 'home', label: 'Home' }, { value: 'way', label: 'On the way' }] },
  { name: 'motherOk', label: 'How is the mother?', type: 'choice', required: true, options: [{ value: 'yes', label: 'She is well' }, { value: 'no', label: 'She is not well' }, { value: 'died', label: 'She died' }] },
];
export async function birthForm(id) {
  const g = store.get(id);
  const p = g && store.get(g.data.patientId);
  if (!p) return missing();
  return h('div', h('h1', 'Record birth'), h('p.lead', p.data.name), await formView({
    type: 'pregnancy', fields: BIRTH, draft: `birth:${id}`, data: g.data, submit: 'Save',
    onSave: async (out, patch) => {
      if (out.deliveryDate <= g.data.lmp) throw Object.assign(new Error(), { friendly: 'The date is before the pregnancy started. Check the date.' });
      await save('pregnancy', { ...patch, status: out.outcome === 'loss' ? 'ended' : 'delivered' }, id);
      if (out.motherOk === 'died') await save('patient', { status: 'died' }, p.id);
      toast('Saved on this phone');
      if (out.motherOk === 'died') replace('event/new?priority=maternal_death');
      else if (out.outcome === 'live') replace(`household/${p.data.householdId}/person?birth=${id}`);
      else if (out.motherOk === 'no') replace(`person/${p.id}/case`);
      else replace(`person/${p.id}`);
    },
  }));
}

export async function eventForm({ id, q }) {
  const old = id && store.get(id);
  if (id && !old) return missing();
  const given = q && PRIORITY.some((o) => o.value === q.get('priority')) ? { priority: q.get('priority') } : {};
  return h('div', h('h1', old ? 'Change community alert' : 'Community alert'), h('p', 'Report sickness or deaths that can spread or need fast action. Do not write names here.'), await formView({
    type: 'event', draft: `event:${id || 'new'}`, data: old ? old.data : { date: today(), community: store.me.user.community || undefined, ...given }, submit: 'Save alert',
    onSave: async (out, patch) => { const r = await save('event', old ? patch : out, id); toast('Alert saved on this phone'); replace(`record/${r.id}`); },
  }));
}

// ---- One record ----
const EDIT = { visit: visitForm, case: caseForm, referral: referForm, pregnancy: pregnancyForm, event: eventForm };
export function editRecord(id) {
  const r = store.get(id);
  return r && isChw() && EDIT[r.type] ? EDIT[r.type]({ id }) : missing();
}

function show(f, v) {
  if (f.type === 'date' || f.type === 'birth') return niceDate(v);
  if (f.type === 'choice' || f.type === 'select') { const o = f.options.find((x) => x.value === v); return o ? o.label : v; }
  if (f.type === 'multi') return v.map((x) => (f.options.find((o) => o.value === x) || { label: x }).label).join(', ');
  if (f.type === 'gps') return `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}`;
  if (f.type === 'check') return v ? 'Yes' : 'No';
  return String(v);
}
/** Lists the answers of a record as question and answer. */
function facts(r, skip = []) {
  const items = [];
  let pic;
  for (const f of TYPES[r.type].fields) {
    const v = r.data[f.name];
    if (v === undefined || f.system || f.by || skip.includes(f.name)) continue;
    if (f.type === 'photo') { pic = h('div', h('p.hint', 'Loading photo')); photoImg(v).then((i) => pic.replaceChildren(i)); continue; }
    items.push(h('div', h('dt', f.label), h('dd', show(f, v))));
  }
  return h('div', items.length > 0 && h('dl.facts', items), pic);
}
const problem = (r) => r.error && h('div.result.urgent', { role: 'alert' }, h('strong', icon('alert'), 'The server did not accept this record'), h('p', r.error), h('p', 'Change the answer and save again.'));

function editButtons(r, path) {
  return h('div.btns.quiet', linkButton('', 'Change', path), button('', 'Entered by mistake', () => {
    if (!confirm('Hide this record? Use this only when it was entered by mistake.')) return;
    if (r.type === 'household' && store.list('patient', (d) => d.householdId === r.id).length) { toast('First remove or move the people in this household.', true); return; }
    save(r.type, { archived: true }, r.id).then(() => { toast('Record hidden'); history.back(); }).catch((e) => toast(e.friendly || 'Not saved. Try again.', true));
  }));
}

function pregnancyFacts(g) {
  const visits = store.list('visit', (d) => d.pregnancyId === g.id).map((v) => v.data);
  const n = nextAnc(g.data, visits);
  return h('dl.facts', h('div', h('dt', 'Now'), h('dd', `${weeksPregnant(g.data.lmp, today())} weeks`)), h('div', h('dt', 'Baby expected'), h('dd', niceDate(dueDate(g.data.lmp)))),
    h('div', h('dt', 'Visits made'), h('dd', visits.filter((v) => v.kind === 'anc' && v.found === 'yes').length)), n && h('div', h('dt', 'Next visit'), h('dd', niceDate(n.due))));
}

/** Call and text buttons. The text carries no names, because SMS is not private. */
function tellSupervisor(r) {
  const s = store.me.supervisor;
  if (!s || !s.phone) return h('p', 'Tell your supervisor now. Their phone number is not in the app.');
  const p = store.get(r.data.patientId);
  const home = p && store.get(p.data.householdId);
  const text = `CHW ALERT. ${r.data.priority ? priorityLabel(r.data.priority) : 'Urgent case'}. Place: ${r.data.community || (home && home.data.community) || store.me.user.community}. Date: ${niceDate(r.data.date)}. Ref ${shortCode(r.id)}. From ${store.me.user.name}.`;
  return h('div', h('p', 'Do not wait for the internet. Call or text now.'), h('div.btns', h('a.btn.primary', { href: `tel:${s.phone}` }, icon('phone'), `Call ${s.name}`), h('a.btn', { href: `sms:${s.phone}?body=${encodeURIComponent(text)}` }, 'Send SMS')));
}

export function recordView(id) {
  const r = store.get(id);
  if (!r || (r.data.archived)) return missing();
  const d = r.data;
  const p = d.patientId && store.get(d.patientId);
  const worker = !isChw() && (store.me.team || []).find((w) => w.id === r.ownerId);
  const title = { visit: () => optionLabel('visit', 'kind', d.kind), event: () => priorityLabel(d.priority), session: () => d.topic }[r.type];
  const parts = [];
  if (r.type === 'case' || r.type === 'visit') {
    const a = assess(d, age(p, d.date));
    const referred = store.list('referral', (x) => (r.type === 'case' ? x.caseId === id : x.patientId === d.patientId && x.date >= d.date)).length;
    if (a.level !== 'ok') {
      parts.push(h(`div.result.${a.level}`, h('strong', icon('alert'), a.level === 'urgent' ? 'Danger sign' : 'Needs follow-up'), h('ul', a.reasons.map((x) => h('li', x))),
        a.level === 'urgent' && isChw() && (referred ? h('p', 'Referral made.') : linkButton('primary.wide', 'Refer now', `person/${d.patientId}/refer?${r.type}=${id}`, 'refer'))));
    }
    if (isChw() && r.type === 'case' && (d.priority || a.level === 'urgent')) parts.push(h('section', h('h2', 'Tell your supervisor'), tellSupervisor(r)));
    if (isChw() && r.type === 'case' && a.level !== 'urgent' && (d.status || 'open') === 'open') parts.push(h('p', `Check on them again: ${niceDate(d.followDate) || `in ${RULES.sickFollowDays} days`}. If they get worse, go back the same day.`));
  }
  if (r.type === 'event' && isChw()) parts.push(h('section', h('h2', 'Tell your supervisor'), tellSupervisor(r)));
  if (r.type === 'case' || r.type === 'event') parts.push(acknowledge(r));
  if (r.type === 'referral') parts.push(referralStatus(r, p));
  if (r.type === 'pregnancy') parts.push((d.status || 'active') === 'active' ? h('div', pregnancyFacts(r), isChw() && h('div.btns', linkButton('primary', 'Record birth', `pregnancy/${id}/birth`))) : h('dl.facts', h('div', h('dt', 'Ended'), h('dd', niceDate(d.deliveryDate))), d.deliveryPlace && h('div', h('dt', 'Place'), h('dd', { facility: 'Health facility', home: 'Home', way: 'On the way' }[d.deliveryPlace]))));
  if (r.type === 'task') {
    return h('div', h('h1', 'Task'), h('p.lead', d.text), h('p', `Do it by ${niceDate(d.date)}${worker ? ` · ${worker.name}` : ''}`), p && h('p', 'About: ', link(`person/${p.id}`, p.data.name)), problem(r),
      d.done ? h('p.result.ok', 'Done') : isChw() ? button('primary.wide', 'Mark as done', (e) => busy(e.currentTarget, async () => { await save('task', { done: true }, id); toast('Task done'); history.back(); }), 'check') : h('p', 'Not done yet.'));
  }
  return h('div', h('h1', title ? title() : TYPES[r.type].title), h('p.lead', p ? link(`person/${p.id}`, p.data.name) : null, p && ' · ', niceDate(d.date), worker && ` · ${worker.name}`), problem(r), parts,
    h('section', h('h2', 'Answers'), facts(r, ['date', 'priority'])), isChw() && EDIT[r.type] && editButtons(r, `record/${id}/edit`), h('p.hint', `Ref ${shortCode(id)}`));
}

function acknowledge(r) {
  const d = r.data;
  if (d.ackAt) return h('div.result.ok', h('strong', icon('check'), `Supervisor saw this on ${niceDate(d.ackAt)}`), d.ackNote && h('p', d.ackNote));
  if (isChw() || !(d.priority || d.level === 'urgent')) return null;
  const note = h('textarea', { rows: 2, id: 'ack', maxlength: 500 });
  return h('section', h('h2', 'Your answer'), h('div.field', h('label', { for: 'ack' }, 'Note to the health worker'), note),
    button('primary.wide', 'I have seen this', (e) => busy(e.currentTarget, async () => { await save(r.type, { ackAt: today(), ackNote: note.value.trim() || null }, r.id); toast('Saved'); document.dispatchEvent(new CustomEvent('redraw')); }), 'check'));
}

function referralStatus(r) {
  const d = r.data;
  const now = d.status || 'sent';
  const fb = h('textarea', { rows: 2, id: 'fb', maxlength: fieldOf('referral', 'feedback').maxLength, value: d.feedback || '' });
  const set = (status) => (e) => busy(e.currentTarget, async () => {
    if (status === 'died' && !confirm('Record that this person died?')) return;
    await save('referral', { status, statusDate: today(), feedback: fb.value.trim() || null }, r.id);
    if (isChw() && status === 'died') await save('patient', { status: 'died' }, d.patientId);
    toast('Referral updated');
    document.dispatchEvent(new CustomEvent('redraw'));
  });
  return h('section', h('h2', 'What happened?'), h('p.result.ok', `${optionLabel('referral', 'status', now)}${d.statusDate ? `, ${niceDate(d.statusDate)}` : ''}`), d.feedback && h('p', d.feedback),
    h('div.field', h('label', { for: 'fb' }, 'What did the facility say?'), fb),
    h('div.btns', fieldOf('referral', 'status').options.filter((o) => o.value !== 'sent' && o.value !== now).map((o) => button('', o.label, set(o.value)))));
}

const refFilter = { open: true };
export function referralsView() {
  const day = today();
  const all = store.list('referral').sort(byDate);
  const open = all.filter((r) => (r.data.status || 'sent') === 'sent');
  const shown = refFilter.open ? open : all;
  const team = new Map((store.me.team || []).map((w) => [w.id, w.name]));
  const set = (v) => () => { refFilter.open = v; document.dispatchEvent(new CustomEvent('redraw')); };
  return h('div', h('h1', 'Referrals'), h('div.tabs', h('button', { type: 'button', 'aria-pressed': String(refFilter.open), onclick: set(true) }, `Waiting (${open.length})`), h('button', { type: 'button', 'aria-pressed': String(!refFilter.open), onclick: set(false) }, `All (${all.length})`)),
    shown.length ? h('div.list', shown.slice(0, 200).map((r) => {
      const p = store.get(r.data.patientId);
      const late = (r.data.status || 'sent') === 'sent' && daysBetween(r.data.date, day) > (RULES.referralFollowDays[r.data.urgency] || 2);
      return row(`record/${r.id}`, p ? p.data.name : 'Person', [r.data.facility, niceDate(r.data.date), optionLabel('referral', 'status', r.data.status || 'sent'), team.get(r.ownerId)].filter(Boolean).join(' · '), late && tag('late'));
    })) : empty(refFilter.open ? 'No one is waiting. All referrals have an answer.' : 'No referrals yet.'));
}

// ---- Health talks ----
export function talksView() {
  const talks = store.me.messages || [];
  const given = store.list('session').sort(byDate);
  return h('div', h('h1', 'Health talks'), talks.length ? h('div.list', talks.map((m) => row(`talk/${m.id}`, m.title, m.topic))) : empty('Talks will come when the phone connects for the first time.'),
    given.length > 0 && h('section', h('h2', 'Talks you gave'), h('div.list', given.slice(0, 20).map((s) => row(`record/${s.id}`, s.data.topic, `${niceDate(s.data.date)} · ${s.data.people} people`)))));
}
export function talkView(id) {
  const m = (store.me.messages || []).find((x) => x.id === id);
  if (!m) return missing();
  const speak = window.speechSynthesis && button('', 'Read aloud', () => {
    const s = window.speechSynthesis;
    if (s.speaking) { s.cancel(); return; }
    const u = new SpeechSynthesisUtterance([m.title, ...m.points].join('. '));
    u.rate = 0.85;
    s.speak(u);
  }, 'talk');
  return h('div', h('h1', m.title), h('ol.talk', m.points.map((p) => h('li', p))), h('div.btns', isChw() && linkButton('primary', 'I gave this talk', `talk/${id}/log`, 'check'), speak));
}
export async function talkLog(id) {
  const m = (store.me.messages || []).find((x) => x.id === id);
  if (!m) return missing();
  return h('div', h('h1', 'Record health talk'), h('p.lead', m.title), await formView({ type: 'session', draft: `talk:${id}`, data: { topic: m.title, date: today() }, submit: 'Save talk', onSave: async (d) => { await save('session', d); toast('Talk saved on this phone'); replace('talks'); } }));
}

// ---- Tasks (supervisor) ----
export async function taskForm(q) {
  const team = store.me.team || [];
  const p = store.get(q.get('patient'));
  let worker = q.get('worker') || '';
  const pick = h('select', { id: 'worker', onchange: () => { worker = pick.value; } }, h('option', { value: '' }, 'Choose one'), team.filter((w) => w.active).map((w) => h('option', { value: w.id, selected: w.id === worker }, w.name)));
  return h('div', h('h1', 'Give a task'), p && h('p.lead', `About ${p.data.name}`), h('div.field', h('label', { for: 'worker' }, 'Health worker'), p ? h('p', (team.find((w) => w.id === worker) || {}).name) : pick), await formView({
    type: 'task', data: { date: today(), ...(p ? { patientId: p.id } : {}) }, submit: 'Send task',
    onSave: async (d) => {
      if (!worker) throw Object.assign(new Error(), { friendly: 'Choose a health worker.' });
      await save('task', d, null, worker);
      toast('Task saved. The health worker gets it at their next sync.');
      go(`worker/${worker}`);
    },
  }));
}
