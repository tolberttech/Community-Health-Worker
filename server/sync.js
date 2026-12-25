// Moves records between phones and the server.
//
// A phone sends only the fields that changed. The server applies them on top of what it has,
// so two people can edit different answers on one record without losing either. If both edit the
// same answer, the one that syncs last is kept and the older version stays in record_history.
// Sending the same change twice has no effect, so a phone may retry after a dropped connection.
import { TYPES, checkValue } from '../public/shared/schema.js';
import { isUuid, addDays, today } from '../public/shared/util.js';

const PULL_LIMIT = 200;
const PUSH_LIMIT = 100;
// A supervisor's phone holds a whole team, so older routine visits and talks stay on
// the server. Pregnancy, child and sick visits always come, because the to-do rules need them.
const SUPERVISOR_DAYS = 90;

/** The people whose records this user may see. Admins see totals only, never patients. */
export function visibleOwners(db, user) {
  if (user.role === 'chw') return [user.id];
  if (user.role === 'supervisor') return db.all("SELECT id FROM users WHERE supervisor_id = ? AND role = 'chw'", user.id).map((r) => r.id);
  return [];
}

function mayWrite(user, type, field, isNew) {
  const supervisorOnly = field.by === 'supervisor' || (TYPES[type].by === 'supervisor' && !field.shared);
  if (user.role === 'chw') return !supervisorOnly;
  if (user.role === 'supervisor') return supervisorOnly || Boolean(field.shared) || (TYPES[type].by === 'supervisor' && isNew);
  return false;
}

class Refused extends Error {}

function applyOne(db, user, change, owners, now) {
  if (!change || !isUuid(change.id) || !Object.hasOwn(TYPES, change.type) || typeof change.set !== 'object' || !change.set) throw new Refused('This record is not valid.');
  const type = change.type;
  const old = db.get('SELECT * FROM records WHERE id = ?', change.id);

  if (old) {
    // The same message for "not yours" and "wrong type", so ids cannot be probed.
    if (!owners.includes(old.owner_id) || old.type !== type) throw new Refused('You cannot change this record.');
  } else if (user.role === 'supervisor') {
    if (TYPES[type].by !== 'supervisor') throw new Refused('Only a health worker can add this record.');
    if (!owners.includes(change.ownerId)) throw new Refused('This health worker is not on your team.');
  } else if (TYPES[type].by === 'supervisor') {
    throw new Refused('Only a supervisor can add this record.');
  }

  const ownerId = old ? old.owner_id : user.role === 'supervisor' ? change.ownerId : user.id;
  const before = old ? JSON.parse(old.data) : {};
  const after = { ...before };
  // One day of slack, because phone clocks are often wrong.
  const lastDay = addDays(today(now), 1);

  for (const f of TYPES[type].fields) {
    if (!Object.hasOwn(change.set, f.name)) continue;
    const v = change.set[f.name];
    if (!mayWrite(user, type, f, !old)) throw new Refused(`You cannot change "${f.label || f.name}".`);
    if (v === null || v === '') { delete after[f.name]; continue; }
    const problem = checkValue({ ...f, required: false }, v, lastDay);
    if (problem) throw new Refused(`${f.label || f.name}: ${problem}`);
    if (f.type === 'ref') {
      const target = db.get('SELECT owner_id FROM records WHERE id = ?', v);
      if (target && target.owner_id !== ownerId) throw new Refused('This record points to someone else\'s record.');
    }
    after[f.name] = v;
  }
  for (const f of TYPES[type].fields) {
    if (f.required && !f.showIf && (after[f.name] === undefined || after[f.name] === false)) throw new Refused(`${f.label || f.name}: Please answer this question.`);
  }

  const text = JSON.stringify(after);
  if (old && text === old.data) return old.rev;
  const at = now.toISOString();
  const seq = db.bump('seq');
  if (old) {
    db.run('INSERT INTO record_history VALUES (?,?,?,?,?)', old.id, old.rev, old.data, old.updated_by, old.updated_at);
    db.run('UPDATE records SET data=?, day=?, rev=rev+1, seq=?, updated_by=?, updated_at=? WHERE id=?', text, after.date || null, seq, user.id, at, old.id);
    return old.rev + 1;
  }
  db.run('INSERT INTO records VALUES (?,?,?,?,1,?,?,?,?)', change.id, type, ownerId, after.date || null, seq, text, user.id, at);
  return 1;
}

export function sync(db, user, body, now = new Date()) {
  const owners = visibleOwners(db, user);
  const changes = Array.isArray(body.changes) ? body.changes.slice(0, PUSH_LIMIT) : [];
  const since = Number.isSafeInteger(body.since) && body.since > 0 ? body.since : 0;

  const results = db.tx(() => {
    const out = changes.map((c) => {
      try {
        return { id: c && c.id, rev: applyOne(db, user, c, owners, now) };
      } catch (e) {
        if (e instanceof Refused) return { id: c && c.id, error: e.message };
        throw e;
      }
    });
    db.run('UPDATE users SET last_sync = ? WHERE id = ?', now.toISOString(), user.id);
    return out;
  });

  const marks = owners.map(() => '?').join(',') || "''";
  const args = [...owners, since];
  let old = '';
  if (user.role === 'supervisor') {
    old = "AND NOT (day < ? AND (type = 'session' OR (type = 'visit' AND json_extract(data,'$.kind') = 'routine')))";
    args.push(addDays(today(now), -SUPERVISOR_DAYS));
  }
  const rows = db.all(`SELECT id, type, owner_id, rev, seq, data FROM records WHERE owner_id IN (${marks}) AND seq > ? ${old} ORDER BY seq LIMIT ${PULL_LIMIT + 1}`, ...args);
  const more = rows.length > PULL_LIMIT;
  if (more) rows.pop();
  if (since === 0 && rows.length) db.audit(user.id, 'records_download', user.role === 'supervisor' ? `team of ${owners.length}` : 'own records');

  const version = db.get("SELECT value FROM meta WHERE key = 'messages'").value;
  const team = user.role === 'supervisor'
    ? db.all("SELECT id, name, phone, community, district, active, last_sync AS lastSync FROM users WHERE supervisor_id = ? AND role = 'chw' ORDER BY name", user.id)
    : undefined;
  const boss = user.supervisor_id && db.get('SELECT name, phone FROM users WHERE id = ?', user.supervisor_id);
  return {
    results,
    records: rows.map((r) => ({ id: r.id, type: r.type, ownerId: r.owner_id, rev: r.rev, data: JSON.parse(r.data) })),
    next: rows.length ? rows[rows.length - 1].seq : since,
    more,
    owners,
    team,
    supervisor: boss || null,
    messageVersion: version,
    messages: body.messageVersion === version ? undefined : listMessages(db, false),
    serverTime: now.toISOString(),
  };
}

export function listMessages(db, all) {
  return db.all(`SELECT * FROM messages ${all ? '' : 'WHERE active = 1'} ORDER BY sort, title`)
    .map((m) => ({ id: m.id, topic: m.topic, title: m.title, points: JSON.parse(m.points), sort: m.sort, active: !!m.active }));
}
