// Fills an EMPTY database with invented people, for training and testing. Never use with real data.
import { openDb } from './db.js';
import { hashPassword } from './auth.js';
import { sync } from './sync.js';
import { seedMessages } from './messages.js';
import { assess } from '../public/shared/clinical.js';
import { uuid, today, addDays, monthsBetween } from '../public/shared/util.js';

export const DEMO_PASSWORD = 'demo-only-2468';

export async function seedDemo(db) {
  if (db.get('SELECT 1 FROM users LIMIT 1')) throw new Error('The database already has users. Demo data goes only into an empty one.');
  seedMessages(db);
  const hash = await hashPassword(DEMO_PASSWORD);
  const day = today();
  const user = (username, name, role, x = {}) => {
    const id = uuid();
    db.run('INSERT INTO users (id,username,name,role,phone,county,district,community,supervisor_id,pass_hash,must_change,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)',
      id, username, name, role, x.phone || '', x.county || '', x.district || '', x.community || '', x.boss || null, hash, new Date().toISOString());
    return db.get('SELECT * FROM users WHERE id = ?', id);
  };
  user('demo.admin', 'Demo Admin', 'admin');
  const boss = user('demo.supervisor', 'Demo Supervisor', 'supervisor', { phone: '0770000001', county: 'Bong', district: 'Demo District' });
  const workers = [['demo.chw', 'Hawa Demo', 'Demo Town A'], ['demo.chw2', 'Flomo Demo', 'Demo Town B'], ['demo.chw3', 'Musu Demo', 'Demo Town C']]
    .map(([u, n, community], i) => user(u, n, 'chw', { phone: `077000001${i}`, county: 'Bong', district: 'Demo District', community, boss: boss.id }));

  // A fixed list of numbers, so the demo looks the same each time.
  let s = 7;
  const rnd = (n) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  const F = ['Kebbeh', 'Fatu', 'Garmai', 'Yassah', 'Nowai', 'Korto', 'Lorpu', 'Siah'];
  const M = ['Mulbah', 'Tokpa', 'Varney', 'Sumo', 'Togar', 'Emmanuel', 'Prince', 'Momo'];

  for (const [wi, w] of workers.entries()) {
    const changes = [];
    const add = (type, set) => { const id = uuid(); for (const k of Object.keys(set)) if (set[k] === undefined) delete set[k]; changes.push({ id, type, set }); return id; };
    for (let i = 0; i < 12; i += 1) {
      const reg = addDays(day, -60 - rnd(100));
      const home = add('household', { head: `${M[rnd(8)]} Sample ${i + 1}`, community: w.community, landmark: ['Near the pump', 'Behind the school', 'By the market'][rnd(3)], gps: { lat: +(7 + rnd(1000) / 10000).toFixed(6), lng: +(-9.5 + rnd(1000) / 10000).toFixed(6), acc: 8 }, water: ['pump', 'open', 'protected'][rnd(3)], toilet: rnd(3) ? 'yes' : 'no', nets: rnd(4), consent: true, date: reg });
      const mum = add('patient', { householdId: home, name: `${F[rnd(8)]} Sample ${i + 1}`, sex: 'f', dob: addDays(day, -365 * (19 + rnd(18)) - rnd(300)), dobEstimated: true, status: 'active', date: reg });
      const dob = addDays(day, -60 - rnd(1300));
      const kid = add('patient', { householdId: home, name: `${(i % 2 ? F : M)[rnd(8)]} Sample ${i + 1}`, sex: i % 2 ? 'f' : 'm', dob, motherId: mum, status: 'active', date: reg });
      if (i % 4 === 0) {
        const lmp = addDays(day, -70 - i * 14 - rnd(20));
        const preg = add('pregnancy', { patientId: mum, date: addDays(lmp, 60), lmp, gravida: 1 + rnd(5), birthPlan: ['facility'], status: 'active' });
        add('visit', { householdId: home, patientId: mum, pregnancyId: preg, kind: 'anc', date: addDays(day, -10 - rnd(35)), found: 'yes', bedNet: 'yes', ironFolic: rnd(2) ? 'yes' : 'no', clinicAnc: 1 + rnd(3), level: 'ok' });
      }
      if (i % 5 === 1) {
        const birth = addDays(day, -2 - rnd(40));
        const g = add('pregnancy', { patientId: mum, date: addDays(birth, -150), lmp: addDays(birth, -278), status: 'delivered', deliveryDate: birth, deliveryPlace: rnd(3) ? 'facility' : 'home', outcome: 'live', motherOk: 'yes' });
        add('visit', { householdId: home, patientId: mum, pregnancyId: g, kind: 'pnc', date: addDays(birth, 1), found: 'yes', breastfeeding: 'yes', level: 'ok' });
      }
      for (let v = 0; v < 3; v += 1) {
        const date = addDays(day, -rnd(28 - wi * 6) - v * 9);
        const m = monthsBetween(dob, date);
        const set = { householdId: home, patientId: kid, kind: 'child', date, found: rnd(8) ? 'yes' : 'away', muac: m >= 6 && m < 60 ? [148, 141, 135, 122, 152, 139, 112, 146][(i + wi) % 8] : undefined, vaccines: ['BCG', 'OPV0', 'OPV1', 'PENTA1', 'PCV1', 'ROTA1'].slice(0, m >= 3 ? 6 : 2) };
        add('visit', { ...set, level: assess(set, m).level });
      }
      if (i % 2 === 0) {
        const date = addDays(day, -rnd(25));
        const m = monthsBetween(dob, date);
        const set = { patientId: kid, date, symptoms: [['fever'], ['cough', 'fever'], ['diarrhoea']][rnd(3)] };
        if (set.symptoms.includes('fever')) { set.feverDays = 1 + rnd(4); set.rdt = rnd(3) ? 'pos' : 'neg'; }
        if (set.symptoms.includes('cough')) { set.coughDays = 2 + rnd(4); set.breaths = 30 + rnd(30); }
        if (set.symptoms.includes('diarrhoea')) set.diarrhoeaDays = 1 + rnd(4);
        if (i === 4) set.dangerChild = ['cannot_drink'];
        const a = assess(set, m);
        const c = add('case', { ...set, level: a.level, classes: a.classes, treatment: ['advice'], status: rnd(2) ? 'recovered' : 'open' });
        if (a.level === 'urgent' || i % 6 === 0) add('referral', { patientId: kid, caseId: c, date, urgency: a.level === 'urgent' ? 'now' : 'today', facility: 'Demo Clinic', reason: a.reasons.join(', ') || 'Needs a check', status: ['sent', 'arrived', 'treated', 'notgone'][rnd(4)], transport: 'bike' });
      }
    }
    if (wi === 1) add('event', { date: addDays(day, -1), priority: 'watery_diarrhoea', community: w.community, sick: 4, dead: 0, called: 'yes', notes: 'Training example.' });
    add('session', { date: addDays(day, -3 - wi), topic: 'Stop malaria', place: 'meeting', people: 18 + rnd(30) });
    for (let i = 0; i < changes.length; i += 100) {
      const bad = sync(db, w, { changes: changes.slice(i, i + 100) }).results.filter((r) => r.error);
      if (bad.length) throw new Error(`Demo record refused: ${bad[0].error}`);
    }
  }
  return { username: ['demo.chw', 'demo.supervisor', 'demo.admin'], password: DEMO_PASSWORD };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const db = openDb(process.env.DB_PATH || 'data/chw.db');
  try {
    const r = await seedDemo(db);
    console.log(`Demo data is ready. Users: ${r.username.join(', ')}. Password for all: ${r.password}`);
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  db.close();
}
