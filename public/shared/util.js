// Small helpers shared by the phone app and the server. No dependencies.

/** Random UUID v4. crypto.randomUUID is missing on older Android browsers. */
export function uuid() {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s);

// Dates are plain "YYYY-MM-DD" strings everywhere, so they sort and compare as text
// and never shift with a time zone.
const pad = (n) => String(n).padStart(2, '0');

export function today(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const toUtc = (day) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));

export function isDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = toUtc(s);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function addDays(day, n) {
  return new Date(toUtc(day) + n * 86400000).toISOString().slice(0, 10);
}

/** Whole days from a to b (negative when b is earlier). */
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000);

/** Completed calendar months from a birth date to a day. */
export function monthsBetween(birth, day) {
  let m = (+day.slice(0, 4) - +birth.slice(0, 4)) * 12 + (+day.slice(5, 7) - +birth.slice(5, 7));
  if (+day.slice(8, 10) < +birth.slice(8, 10)) m -= 1;
  return m;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function niceDate(day) {
  if (!isDay(day)) return '';
  return `${+day.slice(8, 10)} ${MONTHS[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`;
}

export function ageText(birth, day) {
  if (!isDay(birth)) return 'Age unknown';
  const days = daysBetween(birth, day);
  if (days < 0) return 'Age unknown';
  if (days < 56) return days === 1 ? '1 day' : `${days} days`;
  const m = monthsBetween(birth, day);
  if (m < 24) return `${m} months`;
  return `${Math.floor(m / 12)} years`;
}
