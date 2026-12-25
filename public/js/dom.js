// Tiny page builder. Text always goes in as text, never as HTML, so records cannot inject code.
const SVG = 'http://www.w3.org/2000/svg';

/** h('button.big', { onclick }, 'Save', child, [more]) */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (props.nodeType || typeof props !== 'object' || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k in el && !['list', 'type', 'role'].includes(k) && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}

export function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}

const PATHS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  people: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-7 7-7s7 3 7 7M16 3.5a4 4 0 010 7M18 14c2.500 1 4 3.500 4 7',
  talk: 'M4 9v6h4l7 5V4L8 9zM18 9c1.500 1.500 1.500 4.500 0 6M20.500 6.500c3 3 3 8 0 11',
  more: 'M4 6h16M4 12h16M4 18h16',
  sick: 'M12 3a2.500 2.500 0 00-2.500 2.500V13a5 5 0 105 0V5.500A2.500 2.500 0 0012 3zM12 9v8',
  refer: 'M3 12h15M12 5l7 7-7 7',
  alert: 'M12 3L2 20h20zM12 10v4M12 17v.500',
  plus: 'M12 4v16M4 12h16',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H2',
  lock: 'M6 11h12v10H6zM8 11V8a4 4 0 018 0v3',
  sync: 'M20 11a8 8 0 00-14.500-4L3 9M3 4v5h5M4 13a8 8 0 0014.500 4L21 15M21 20v-5h-5',
  check: 'M4 12l5 6L20 6',
  phone: 'M5 3h4l2 5-2.500 2a12 12 0 005.500 5.500l2-2.500 5 2v4c0 1-1 2-2 2C10 21 3 14 3 5c0-1 1-2 2-2z',
  chev: 'M9 5l7 7-7 7',
  back: 'M15 5l-7 7 7 7',
  mother: 'M12 7a3 3 0 100-6 3 3 0 000 6zM9 9h5c2 2 4 4 4 7h-3v7H9z',
  child: 'M12 9a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM5 12c4 2 10 2 14 0M12 13v4l-3 5M12 17l3 5',
  pin: 'M12 22s7-7 7-13a7 7 0 10-14 0c0 6 7 13 7 13zM12 11.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5z',
  log: 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 17a4 4 0 100-8 4 4 0 000 8z',
};
export function icon(name) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', PATHS[name]);
  s.append(p);
  return s;
}

let toastTimer;
export function toast(text, bad) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.className = bad ? 'show bad' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, bad ? 7000 : 3500);
}

export const go = (path) => { location.hash = `#/${path}`; };
export const replace = (path) => { location.replace(`#/${path}`); };

export const link = (path, ...kids) => h('a', { href: `#/${path}` }, ...kids);
export const button = (cls, label, onclick, ic) => h(`button${cls ? `.${cls}` : ''}`, { type: 'button', onclick }, ic && icon(ic), label);
export const linkButton = (cls, label, path, ic) => h(`a.btn${cls ? `.${cls}` : ''}`, { href: `#/${path}` }, ic && icon(ic), label);

/** A list row that opens another page. */
export function row(path, title, detail, side) {
  return h('a.row', { href: `#/${path}` }, h('span.row-main', h('strong', title), detail && h('span.sub', detail)), side, icon('chev'));
}
export const empty = (text, ...actions) => h('div.empty', h('p', text), ...actions);
export const LEVELS = { urgent: 'Urgent', late: 'Late', due: 'Due', watch: 'Watch', ok: 'No danger sign' };
export const tag = (level, text) => h(`span.tag.${level}`, text || LEVELS[level]);

/** Runs an async job from a button: blocks double taps and shows errors in plain words. */
export async function busy(btn, job) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await job(); } catch (e) { toast(e.friendly || e.message || 'Something went wrong.', true); if (!e.friendly) console.error(e); }
  btn.disabled = false;
}
