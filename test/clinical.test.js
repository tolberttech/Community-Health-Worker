import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, buildAlerts, nextAnc, nextPnc, vaccinesDue, dueDate } from '../public/shared/clinical.js';
import { addDays, monthsBetween, isDay, ageText } from '../public/shared/util.js';
import { checkForm } from '../public/shared/schema.js';

const DAY = '2026-06-15';
const rec = (type, data, id = `${type}-${Math.random()}`) => ({ id, type, ownerId: 'w', data });

test('dates', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(monthsBetween('2026-01-31', '2026-02-28'), 0);
  assert.equal(monthsBetween('2025-06-15', DAY), 12);
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(ageText('2026-06-14', DAY), '1 day');
  assert.equal(dueDate('2026-01-01'), '2026-10-08');
});

test('danger signs are urgent and limits sit exactly on the edge', () => {
  assert.equal(assess({ symptoms: ['fever'], feverDays: 6, rdt: 'neg' }, 24).level, 'ok');
  assert.equal(assess({ symptoms: ['fever'], feverDays: 7 }, 24).level, 'urgent');
  assert.equal(assess({ symptoms: ['cough'], breaths: 49 }, 11).level, 'ok');
  assert.deepEqual(assess({ symptoms: ['cough'], breaths: 50 }, 11).classes, ['pneumonia']);
  assert.equal(assess({ symptoms: ['cough'], breaths: 40 }, 12).level, 'watch');
  assert.equal(assess({ symptoms: ['cough'], breaths: 60 }, 1).level, 'urgent');
  assert.equal(assess({ muac: 114 }, 24).level, 'urgent');
  assert.equal(assess({ muac: 115 }, 24).level, 'watch');
  assert.equal(assess({ muac: 125 }, 24).level, 'ok');
  assert.equal(assess({ symptoms: ['fever'], dangerChild: ['convulsions'] }, 24).level, 'urgent');
  assert.equal(assess({ symptoms: ['fever'], priority: 'bleeding_fever' }, 400).level, 'urgent');
});

test('pregnancy and after-birth schedule', () => {
  const p = { lmp: addDays(DAY, -100), date: addDays(DAY, -30) };
  assert.equal(nextAnc(p, []).due, addDays(p.lmp, 84));
  assert.equal(nextAnc(p, [{ kind: 'anc', found: 'yes', date: DAY }]).due, addDays(p.lmp, 140));
  assert.equal(nextAnc(p, [{ kind: 'anc', found: 'away', date: DAY }]).due, addDays(p.lmp, 84), 'a missed visit does not count');
  const b = { deliveryDate: DAY };
  assert.equal(nextPnc(b, []).due, addDays(DAY, 1));
  assert.equal(nextPnc(b, [{ kind: 'pnc', found: 'yes', date: addDays(DAY, 3) }]).due, addDays(DAY, 7));
});

test('vaccines by age', () => {
  assert.equal(vaccinesDue(DAY, ['BCG', 'OPV0'], DAY), null);
  assert.equal(vaccinesDue(addDays(DAY, -42), ['BCG', 'OPV0'], DAY).missing.length, 4);
  assert.ok(!vaccinesDue(addDays(DAY, -42), [], DAY).missing.includes('OPV0'), 'birth polio dose is not asked for late');
});

test('to-do list', () => {
  const mum = rec('patient', { name: 'A', dob: '2000-01-01', status: 'active' }, 'mum');
  const moved = rec('patient', { name: 'B', dob: '2000-01-01', status: 'moved' }, 'moved');
  const sick = rec('case', { patientId: 'mum', date: addDays(DAY, -1), level: 'urgent', symptoms: ['fever'], feverDays: 9, status: 'open' }, 'c1');
  const run = (...x) => buildAlerts([mum, moved, ...x], DAY).map((a) => [a.key.split(':')[0], a.level]);
  assert.deepEqual(run(sick), [['refer', 'urgent']]);
  assert.deepEqual(run(sick, rec('referral', { patientId: 'mum', caseId: 'c1', date: DAY, urgency: 'now', status: 'sent' })).sort(), [['case', 'due'], ['referral', 'due']]);
  assert.deepEqual(run({ ...sick, data: { ...sick.data, status: 'recovered' } }), []);
  assert.deepEqual(run({ ...sick, data: { ...sick.data, archived: true } }), []);
  assert.deepEqual(run({ ...sick, data: { ...sick.data, patientId: 'moved' } }), []);
});

test('to-do list: malnutrition found while sick or on a missed visit, and order', () => {
  const kid = rec('patient', { name: 'K', dob: addDays(DAY, -700), status: 'active' }, 'k');
  const c = rec('case', { patientId: 'k', date: addDays(DAY, -10), muac: 120, status: 'recovered', symptoms: ['cough'] });
  const away = rec('visit', { patientId: 'k', date: addDays(DAY, -9), kind: 'child', found: 'away', muac: 120 });
  assert.deepEqual(buildAlerts([kid, c], DAY).map((a) => a.key.split(':')[0]), ['muac', 'vax']);
  assert.equal(buildAlerts([kid, away], DAY)[0].due, addDays(DAY, -2));
  assert.equal(buildAlerts([kid], DAY)[0].title, 'Check the vaccine card');
});

test('forms: required, hidden and future answers', () => {
  const v = { patientId: '00000000-0000-4000-8000-000000000000', date: DAY, symptoms: ['cough'] };
  assert.deepEqual(checkForm('case', v, { ageMonths: 20 }, DAY), {});
  assert.ok(checkForm('case', { ...v, date: addDays(DAY, 1) }, {}, DAY).date);
  assert.ok(checkForm('case', { ...v, breaths: NaN }, { ageMonths: 20 }, DAY).breaths);
  assert.ok(checkForm('household', { head: 'A', community: 'B' }, {}, DAY).consent, 'consent is needed');
});
