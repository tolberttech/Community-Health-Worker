// Totals for supervisors and admins. No names or patient details leave this file.
import { addDays, daysBetween, today } from '../public/shared/util.js';
import { RULES } from '../public/shared/clinical.js';

const live = "COALESCE(json_extract(data,'$.archived'),0) = 0";
const j = (k) => `json_extract(data,'$.${k}')`;

export function report(db, user, { from, to, county, chw }, now = new Date()) {
  let people = user.role === 'supervisor'
    ? db.all("SELECT * FROM users WHERE role='chw' AND supervisor_id = ? ORDER BY name", user.id)
    : db.all("SELECT * FROM users WHERE role='chw' ORDER BY county, name");
  const all = people;
  if (county) people = people.filter((p) => p.county === county);
  if (chw) people = people.filter((p) => p.id === chw);
  const ids = JSON.stringify(people.map((p) => p.id));
  const mine = 'owner_id IN (SELECT value FROM json_each(?))';
  const day = today(now);

  const count = (type, extra = '', ...args) => db.get(`SELECT COUNT(*) n FROM records WHERE ${mine} AND type='${type}' AND ${live} ${extra}`, ids, ...args).n;
  const between = 'AND day BETWEEN ? AND ?';
  const groupBy = (type, expr, extra, ...args) => db.all(`SELECT ${expr} k, COUNT(*) n FROM records WHERE ${mine} AND type='${type}' AND ${live} ${extra} GROUP BY k`, ids, ...args);
  const asMap = (rows) => Object.fromEntries(rows.filter((r) => r.k != null).map((r) => [r.k, r.n]));

  const totals = {
    households: count('household'),
    patients: count('patient', `AND COALESCE(${j('status')},'active')='active'`),
    under5: count('patient', `AND COALESCE(${j('status')},'active')='active' AND ${j('dob')} > ?`, `${+day.slice(0, 4) - 5}${day.slice(4)}`),
    pregnant: count('pregnancy', `AND COALESCE(${j('status')},'active')='active'`),
    visits: count('visit', between, from, to),
    met: count('visit', `${between} AND ${j('found')}='yes'`, from, to),
    cases: count('case', between, from, to),
    urgent: count('case', `${between} AND ${j('level')}='urgent'`, from, to),
    referrals: count('referral', between, from, to),
    births: count('pregnancy', `AND ${j('deliveryDate')} BETWEEN ? AND ?`, from, to),
    facilityBirths: count('pregnancy', `AND ${j('deliveryDate')} BETWEEN ? AND ? AND ${j('deliveryPlace')}='facility'`, from, to),
    talks: count('session', between, from, to),
    listeners: db.get(`SELECT COALESCE(SUM(${j('people')}),0) n FROM records WHERE ${mine} AND type='session' AND ${live} ${between}`, ids, from, to).n,
  };

  const classes = asMap(db.all(`SELECT c.value k, COUNT(*) n FROM records r, json_each(r.data,'$.classes') c
    WHERE r.${mine} AND r.type='case' AND COALESCE(json_extract(r.data,'$.archived'),0)=0 AND r.day BETWEEN ? AND ? GROUP BY k`, ids, from, to));
  const referralStatus = asMap(groupBy('referral', `COALESCE(${j('status')},'sent')`, between, from, to));
  const places = asMap(groupBy('pregnancy', j('deliveryPlace'), `AND ${j('deliveryDate')} BETWEEN ? AND ?`, from, to));

  // Whole weeks counted back from the last day, oldest first.
  const byDay = asMap(groupBy('visit', 'day', between, from, to));
  const weeks = [];
  for (let end = to; end >= from && weeks.length < 53; end = addDays(end, -7)) {
    const start = addDays(end, -6) < from ? from : addDays(end, -6);
    let n = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) n += byDay[d] || 0;
    weeks.unshift({ start, end, n });
  }

  // Newest arm tape reading for each child still living in the area.
  const muac = db.all(`SELECT v.pid, v.muac, MAX(v.day) FROM (
      SELECT ${j('patientId')} pid, ${j('muac')} muac, day FROM records WHERE ${mine} AND type IN ('visit','case') AND ${live} AND ${j('muac')} IS NOT NULL
    ) v JOIN records p ON p.id = v.pid
    WHERE COALESCE(json_extract(p.data,'$.status'),'active')='active' AND COALESCE(json_extract(p.data,'$.archived'),0)=0 GROUP BY v.pid`, ids);
  totals.muacRed = muac.filter((m) => m.muac < RULES.muacRed).length;
  totals.muacYellow = muac.filter((m) => m.muac >= RULES.muacRed && m.muac < RULES.muacYellow).length;

  const by = (type, extra = '', ...args) => asMap(db.all(`SELECT owner_id k, COUNT(*) n FROM records WHERE ${mine} AND type='${type}' AND ${live} ${extra} GROUP BY k`, ids, ...args));
  const h = by('household');
  const v = by('visit', between, from, to);
  const c = by('case', between, from, to);
  const open = db.all(`SELECT owner_id o, day, ${j('urgency')} u FROM records WHERE ${mine} AND type='referral' AND ${live} AND COALESCE(${j('status')},'sent')='sent'`, ids);
  totals.openReferrals = open.length;
  const late = open.filter((r) => daysBetween(r.day, day) > (RULES.referralFollowDays[r.u] || 2));
  totals.lateReferrals = late.length;

  const events = db.all(`SELECT id, owner_id, type, day, ${j('priority')} priority, ${j('sick')} sick, ${j('dead')} dead, ${j('ackAt')} ackAt, ${j('community')} community
    FROM records WHERE ${mine} AND type IN ('case','event') AND ${live} AND ${j('priority')} IS NOT NULL ${between} ORDER BY day DESC LIMIT 100`, ids, from, to);
  const who = Object.fromEntries(people.map((p) => [p.id, p]));

  return {
    from, to, totals, weeks, classes, referralStatus, places,
    workers: people.map((p) => ({
      id: p.id, name: p.name, community: p.community, county: p.county, active: !!p.active, lastSync: p.last_sync,
      households: h[p.id] || 0, visits: v[p.id] || 0, cases: c[p.id] || 0,
      openReferrals: open.filter((r) => r.o === p.id).length, lateReferrals: late.filter((r) => r.o === p.id).length,
    })),
    priority: events.map((e) => ({
      day: e.day, priority: e.priority, sick: e.type === 'case' ? 1 : e.sick, dead: e.dead, seen: !!e.ackAt,
      community: e.community || who[e.owner_id].community, county: who[e.owner_id].county, worker: who[e.owner_id].name,
    })),
    choices: { counties: [...new Set(all.map((p) => p.county).filter(Boolean))].sort(), workers: all.map((p) => ({ id: p.id, name: p.name, county: p.county })) },
  };
}
