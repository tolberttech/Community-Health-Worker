// Health rules: what is a danger sign, what is due, and when.
//
// NOT YET CHECKED AGAINST LIBERIA'S OFFICIAL GUIDES. The numbers follow common WHO and UNICEF
// practice from general knowledge; they were not compared with the current Ministry of Health
// documents. The Ministry must check and approve this file before the app is used for real care.
// All numbers sit in the constants below so they can be changed in one place.
import { addDays, daysBetween, monthsBetween, today as todayFn } from './util.js';
import { dangerLabel, priorityLabel, VACCINE_FIELD_OPTIONS } from './schema.js';

export const RULES = {
  feverDays: 7,
  coughDays: 14,
  diarrhoeaDays: 14,
  muacRed: 115, // below this: severe
  muacYellow: 125, // below this: moderate
  breaths: { under2m: 60, under12m: 50, under60m: 40 },
  // WHO 2016 model: a contact by each of these weeks of pregnancy.
  ancWeeks: [12, 20, 26, 30, 34, 36, 38, 40],
  // Days after birth: day 1, day 3, week 1 to 2, week 6.
  pncDays: [1, 3, 7, 42],
  // How long after the due day before an item is shown as late.
  graceDays: { anc: 7, pnc: 1, vaccine: 14, follow: 0 },
  sickFollowDays: 3,
  urgentFollowDays: 1,
  childVisitMonths: 3,
  malnutritionVisitDays: 7,
  referralFollowDays: { now: 1, today: 2, soon: 7 },
};

// Usual ages for each vaccine. Confirm against the current Liberia EPI schedule.
export const VACCINES = [
  { days: 0, label: 'Birth', give: ['BCG', 'OPV0'] },
  { days: 42, label: '6 weeks', give: ['OPV1', 'PENTA1', 'PCV1', 'ROTA1'] },
  { days: 70, label: '10 weeks', give: ['OPV2', 'PENTA2', 'PCV2', 'ROTA2'] },
  { days: 98, label: '14 weeks', give: ['OPV3', 'PENTA3', 'PCV3', 'IPV'] },
  { days: 274, label: '9 months', give: ['MCV1', 'YF', 'TCV'] },
  { days: 457, label: '15 months', give: ['MCV2'] },
];
// These have an upper age limit, so stop asking for them once a child is older.
const TOO_OLD_DAYS = { OPV0: 14, ROTA1: 365, ROTA2: 365, BCG: 365 };
const vaccineLabel = Object.fromEntries(VACCINE_FIELD_OPTIONS.map((o) => [o.value, o.label]));

export const dueDate = (lmp) => addDays(lmp, 280);
export const weeksPregnant = (lmp, day) => Math.floor(daysBetween(lmp, day) / 7);

/**
 * Looks at the answers on a sick person or visit form.
 * Returns { level: 'ok'|'watch'|'urgent', reasons: [text], classes: [name] }.
 */
export function assess(d, ageMonths) {
  const urgent = [];
  const watch = [];
  const classes = new Set();
  const has = (v) => Array.isArray(d.symptoms) && d.symptoms.includes(v);

  for (const key of ['dangerNewborn', 'dangerChild', 'dangerMother', 'dangerAdult']) {
    for (const v of d[key] || []) urgent.push(dangerLabel(v));
  }
  if (d.swollenFeet === 'yes') urgent.push('Swelling of both feet');
  if (d.priority) urgent.push(priorityLabel(d.priority));
  if (d.condition === 'worse') urgent.push('Getting worse');

  if (d.muac != null) {
    if (d.muac < RULES.muacRed) urgent.push('Arm tape is red (severe malnutrition)');
    else if (d.muac < RULES.muacYellow) watch.push('Arm tape is yellow (malnutrition)');
    if (d.muac < RULES.muacYellow) classes.add('malnutrition');
  }
  if (d.swollenFeet === 'yes' || (d.dangerChild || []).includes('swollen_feet')) classes.add('malnutrition');

  if (has('fever')) {
    if (d.feverDays >= RULES.feverDays) urgent.push(`Fever for ${RULES.feverDays} days or more`);
    if (ageMonths != null && ageMonths < 2) urgent.push('Fever in a baby under 2 months');
    if (d.rdt === 'pos') { classes.add('malaria'); watch.push('Malaria test is positive'); } else classes.add('fever');
  }
  if (has('cough')) {
    if (d.coughDays >= RULES.coughDays) urgent.push(`Cough for ${RULES.coughDays} days or more`);
    let fast = false;
    if (d.breaths != null && ageMonths != null && ageMonths < 60) {
      const b = RULES.breaths;
      const limit = ageMonths < 2 ? b.under2m : ageMonths < 12 ? b.under12m : b.under60m;
      fast = d.breaths >= limit;
      if (fast) (ageMonths < 2 ? urgent : watch).push(`Fast breathing (${limit} or more in 1 minute)`);
    }
    classes.add(fast || (d.dangerChild || []).includes('chest_indrawing') ? 'pneumonia' : 'cough');
  }
  if (has('diarrhoea')) {
    classes.add('diarrhoea');
    if (d.diarrhoeaDays >= RULES.diarrhoeaDays) urgent.push(`Diarrhoea for ${RULES.diarrhoeaDays} days or more`);
  }
  if (Array.isArray(d.symptoms) && classes.size === 0) classes.add('other');

  const level = urgent.length ? 'urgent' : watch.length ? 'watch' : 'ok';
  return { level, reasons: [...new Set([...urgent, ...watch])], classes: [...classes] };
}

/** Next pregnancy contact after the ones already made, or null. */
export function nextAnc(preg, visits) {
  const done = visits.filter((v) => v.kind === 'anc' && v.found === 'yes').map((v) => v.date).sort();
  let from = preg.date || preg.lmp;
  if (done.length) from = done[done.length - 1];
  // A contact covers the schedule point it falls near (up to 2 weeks early).
  const covered = done.length ? daysBetween(preg.lmp, from) + 14 : daysBetween(preg.lmp, from) - 1;
  for (const w of RULES.ancWeeks) {
    if (w * 7 > covered) return { due: addDays(preg.lmp, w * 7), label: `Pregnancy visit, week ${w}` };
  }
  return null;
}

/** Next visit to a mother and baby after birth, or null. */
export function nextPnc(preg, visits) {
  const done = visits.filter((v) => v.kind === 'pnc' && v.found === 'yes').map((v) => daysBetween(preg.deliveryDate, v.date));
  const last = done.length ? Math.max(...done) : -1;
  for (const d of RULES.pncDays) {
    if (d > last) return { due: addDays(preg.deliveryDate, d), label: `After-birth visit, day ${d}` };
  }
  return null;
}

/** Vaccines due by a day and not on the card. */
export function vaccinesDue(dob, given, day) {
  const age = daysBetween(dob, day);
  const have = new Set(given);
  const missing = [];
  let due = null;
  for (const step of VACCINES) {
    if (step.days > age) break;
    for (const v of step.give) {
      if (have.has(v) || (TOO_OLD_DAYS[v] != null && age > TOO_OLD_DAYS[v])) continue;
      missing.push(v);
      if (!due) due = addDays(dob, step.days);
    }
  }
  return missing.length ? { due, missing, labels: missing.map((v) => vaccineLabel[v]) } : null;
}

const byId = (list) => new Map(list.map((r) => [r.id, r]));
function group(list, key) {
  const m = new Map();
  for (const r of list) {
    const k = r.data[key];
    if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}
const latest = (list) => list.reduce((a, b) => (!a || b.data.date > a.data.date ? b : a), null);

/**
 * Builds the to-do list from the records on the phone. Works with no network.
 * Records look like { id, type, ownerId, data }. Returns alerts sorted most pressing first:
 * { key, level: 'urgent'|'late'|'due', title, detail, due, patientId, action }
 */
export function buildAlerts(records, day = todayFn(), lookAhead = 7) {
  const live = records.filter((r) => !r.data.archived);
  const of = (t) => live.filter((r) => r.type === t);
  const households = byId(of('household'));
  const patients = byId(of('patient').filter((p) => (p.data.status || 'active') === 'active'));
  const visits = of('visit');
  const visitsByPatient = group(visits, 'patientId');
  const visitsByPreg = group(visits, 'pregnancyId');
  const casesByPatient = group(of('case'), 'patientId');
  const visitsByCase = group(visits, 'caseId');
  const refsByCase = group(of('referral'), 'caseId');
  const soon = addDays(day, lookAhead);
  const out = [];

  const add = (p, a) => {
    if (a.due > soon) return;
    const late = daysBetween(a.due, day) > (a.grace || 0);
    const hh = p && households.get(p.data.householdId);
    out.push({
      ...a,
      level: a.urgent ? 'urgent' : late ? 'late' : 'due',
      patientId: p ? p.id : undefined,
      ownerId: a.ownerId || (p && p.ownerId),
      who: p ? p.data.name : '',
      place: hh ? hh.data.community : '',
    });
  };

  for (const t of of('task')) {
    if (!t.data.done) add(patients.get(t.data.patientId), { key: `task:${t.id}`, title: t.data.text, detail: 'Task from your supervisor', due: t.data.date, action: { kind: 'task', id: t.id }, ownerId: t.ownerId });
  }

  for (const c of of('case')) {
    const p = patients.get(c.data.patientId);
    if (!p || (c.data.status && c.data.status !== 'open')) continue;
    const fu = (visitsByCase.get(c.id) || []).filter((v) => v.data.found === 'yes');
    const last = latest(fu);
    if (c.data.level === 'urgent' && !fu.length && !(refsByCase.get(c.id) || []).length) {
      add(p, { key: `refer:${c.id}`, urgent: true, title: 'Danger sign: refer now', detail: assess(c.data, p.data.dob ? monthsBetween(p.data.dob, c.data.date) : null).reasons.join(', '), due: c.data.date, action: { kind: 'refer', caseId: c.id } });
      continue;
    }
    let due;
    if (last) due = last.data.nextDate || addDays(last.data.date, last.data.condition === 'worse' ? RULES.urgentFollowDays : RULES.sickFollowDays);
    else due = c.data.followDate || addDays(c.data.date, c.data.level === 'urgent' ? RULES.urgentFollowDays : RULES.sickFollowDays);
    add(p, { key: `case:${c.id}`, title: 'Check on sick person', detail: '', due, action: { kind: 'visit', visit: 'followup', caseId: c.id } });
  }

  for (const r of of('referral')) {
    const p = patients.get(r.data.patientId);
    if (!p || (r.data.status || 'sent') !== 'sent') continue;
    const due = addDays(r.data.date, RULES.referralFollowDays[r.data.urgency] || 2);
    add(p, { key: `referral:${r.id}`, title: 'Did they reach the facility?', detail: r.data.facility, due, action: { kind: 'referral', id: r.id } });
  }

  for (const g of of('pregnancy')) {
    const p = patients.get(g.data.patientId);
    if (!p) continue;
    const status = g.data.status || 'active';
    const vs = (visitsByPreg.get(g.id) || []).map((v) => v.data);
    if (status === 'active') {
      const edd = dueDate(g.data.lmp);
      if (edd <= soon) add(p, { key: `birth:${g.id}`, urgent: daysBetween(edd, day) > 7, title: edd < day ? 'Past the birth date' : 'Baby is due soon', detail: 'Check the birth plan or record the birth', due: edd, action: { kind: 'pregnancy', id: g.id } });
      const n = nextAnc(g.data, vs);
      if (n) add(p, { key: `anc:${g.id}`, weight: 1, title: n.label, detail: `${weeksPregnant(g.data.lmp, day)} weeks pregnant`, due: n.due, grace: RULES.graceDays.anc, action: { kind: 'visit', visit: 'anc', pregnancyId: g.id } });
    } else if (status === 'delivered' && g.data.deliveryDate && g.data.motherOk !== 'died' && daysBetween(g.data.deliveryDate, day) <= 56) {
      const n = nextPnc(g.data, vs);
      if (n) add(p, { key: `pnc:${g.id}`, title: n.label, detail: 'Check mother and baby', due: n.due, grace: RULES.graceDays.pnc, action: { kind: 'visit', visit: 'pnc', pregnancyId: g.id } });
    }
  }

  for (const p of patients.values()) {
    if (!p.data.dob) continue;
    const age = monthsBetween(p.data.dob, day);
    const vs = (visitsByPatient.get(p.id) || []);
    if (age >= 0 && age < 24) {
      const given = vs.flatMap((v) => v.data.vaccines || []);
      const v = vaccinesDue(p.data.dob, given, day);
      const seen = vs.some((x) => x.data.vaccines);
      if (v) add(p, { key: `vax:${p.id}`, weight: 2, title: seen || age < 2 ? 'Vaccines due' : 'Check the vaccine card', detail: !seen && age >= 2 ? 'No card seen yet' : v.labels.slice(0, 4).join(', ') + (v.labels.length > 4 ? ` and ${v.labels.length - 4} more` : ''), due: v.due, grace: RULES.graceDays.vaccine, action: { kind: 'visit', visit: 'child' } });
    }
    if (age >= 0 && age < 60) {
      const seenSick = casesByPatient.get(p.id) || [];
      const measured = latest([...vs, ...seenSick].filter((v) => v.data.muac != null));
      if (measured && measured.data.muac < RULES.muacYellow) {
        const last = latest([measured, ...vs.filter((v) => v.data.found === 'yes')]);
        add(p, { key: `muac:${p.id}`, title: 'Malnutrition check', detail: `Last arm tape ${measured.data.muac} mm`, due: addDays(last.data.date, RULES.malnutritionVisitDays), action: { kind: 'visit', visit: 'child' } });
      }
    }
    // Visits the health worker planned by hand.
    const lastRoutine = latest(vs.filter((v) => !v.data.caseId && !v.data.pregnancyId));
    if (lastRoutine && lastRoutine.data.nextDate) {
      add(p, { key: `next:${lastRoutine.id}`, title: 'Planned visit', detail: '', due: lastRoutine.data.nextDate, action: { kind: 'visit', visit: lastRoutine.data.kind } });
    }
  }

  const rank = { urgent: 0, late: 1, due: 2 };
  // Sick people, births and referrals come before routine pregnancy visits and vaccines.
  return out.sort((a, b) => rank[a.level] - rank[b.level] || (a.weight || 0) - (b.weight || 0) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
}
