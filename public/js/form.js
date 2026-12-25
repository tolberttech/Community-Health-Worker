// Draws any form from the shared schema. Keeps a draft, so a call, a dead battery or the camera
// closing the app does not lose work.
import { h, icon, button, toast, busy } from './dom.js';
import { checkForm, checkValue, TYPES } from '../shared/schema.js';
import { today, addDays, monthsBetween, ageText, uuid } from '../shared/util.js';
import * as store from './store.js';

let nextId = 0;

/**
 * options: { type, fields?, data, ctx, draft, submit, note?(data), skip?, suggest?, onSave(data, patch) }
 * ctx may be a function of the current answers.
 */
export async function formView(o) {
  const original = o.data || {};
  const saved = o.draft ? await store.kvGet(`draft:${o.draft}`) : null;
  const data = { ...original, ...(saved || {}) };
  const ctxOf = () => (typeof o.ctx === 'function' ? o.ctx(data) : o.ctx || {});
  const fields = (o.fields || TYPES[o.type].fields.filter((f) => !f.system && f.by !== 'supervisor')).filter((f) => !(o.skip || []).includes(f.name));
  const boxes = new Map();
  const noteBox = h('div', { 'aria-live': 'polite' });
  let draftTimer;
  let closed = false;

  const keepDraft = () => {
    if (!o.draft || closed) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { if (!closed && store.me) store.kvSet(`draft:${o.draft}`, data).catch(() => {}); }, 500);
  };
  const refresh = () => {
    const ctx = ctxOf();
    for (const f of fields) boxes.get(f.name).hidden = Boolean(f.showIf && !f.showIf(data, ctx));
    if (o.note) noteBox.replaceChildren(...[o.note(data, ctx)].filter(Boolean));
  };
  const set = (name, v) => {
    if (v === '' || v === undefined || (Array.isArray(v) && !v.length)) delete data[name]; else data[name] = v;
    boxes.get(name).querySelector('.error').textContent = '';
    boxes.get(name).classList.remove('wrong');
    refresh();
    keepDraft();
  };

  for (const f of fields) boxes.set(f.name, drawField(f, data, set, o));

  const submit = h('button.primary.wide', { type: 'submit' }, icon('check'), o.submit || 'Save');
  const form = h('form', { novalidate: true, autocomplete: 'off', onsubmit: (e) => { e.preventDefault(); busy(submit, trySave); } },
    saved && h('div.notice', h('p', 'We kept your unfinished form.'), button('', 'Start again', async () => {
      closed = true;
      clearTimeout(draftTimer);
      await store.kvDel(`draft:${o.draft}`);
      document.dispatchEvent(new CustomEvent('redraw'));
    })),
    [...boxes.values()], noteBox, submit);

  async function trySave() {
    const ctx = ctxOf();
    const out = {};
    for (const f of fields) if (!(f.showIf && !f.showIf(data, ctx)) && data[f.name] !== undefined) out[f.name] = data[f.name];
    // System values given by the page (such as the person's id) are checked too.
    for (const k of Object.keys(original)) if (!fields.some((f) => f.name === k)) out[k] = original[k];
    if (data.dobEstimated !== undefined) out.dobEstimated = data.dobEstimated;
    let errors = {};
    if (o.fields) for (const f of fields) { const e = !(f.showIf && !f.showIf(data, ctx)) && checkValue(f, data[f.name], today()); if (e) errors[f.name] = e; } else errors = checkForm(o.type, out, ctx, today());
    const names = Object.keys(errors);
    for (const f of fields) {
      boxes.get(f.name).querySelector('.error').textContent = errors[f.name] || '';
      boxes.get(f.name).classList.toggle('wrong', Boolean(errors[f.name]));
    }
    if (names.length) {
      const first = boxes.get(fields.map((f) => f.name).find((n) => errors[n]));
      if (first) {
        first.scrollIntoView({ block: 'center' });
        const i = first.querySelector('input,select,textarea,button');
        if (i) i.focus({ preventScroll: true });
      }
      toast(first ? 'Check the answers marked in red.' : errors[names[0]], true);
      return;
    }
    const patch = {};
    for (const k of new Set([...Object.keys(original), ...Object.keys(out)])) if (JSON.stringify(original[k]) !== JSON.stringify(out[k])) patch[k] = out[k] === undefined ? null : out[k];
    await o.onSave(out, patch);
    closed = true;
    clearTimeout(draftTimer);
    if (o.draft && store.me) await store.kvDel(`draft:${o.draft}`);
  }

  refresh();
  return form;
}

function drawField(f, data, set, o) {
  const id = `f${nextId += 1}`;
  const v = data[f.name];
  const hint = f.hint && h('p.hint', { id: `${id}h` }, f.hint);
  const error = h('p.error', { id: `${id}e`, role: 'alert' });
  const label = [f.label, !f.required && f.type !== 'check' && !f.danger && h('span.optional', ' (optional)')];
  const common = { id, name: f.name, 'aria-describedby': `${hint ? `${id}h ` : ''}${id}e` };
  const wrap = (...kids) => h('div.field', { 'data-field': f.name }, h('label', { for: id }, label), hint, ...kids, error);
  const group = (...kids) => h('fieldset.field', { 'data-field': f.name }, h('legend', label), hint, ...kids, error);

  const chips = (type) => {
    let now = data[f.name];
    return h(`div.chips${f.danger ? '.danger' : ''}`, f.options.map((op) => {
      const isOn = type === 'radio' ? now === op.value : (now || []).includes(op.value);
      return h('label.chip', h('input', {
        type, name: `${id}`, value: op.value, checked: isOn,
        onchange: (e) => {
          if (type === 'radio') now = op.value;
          else now = e.target.checked ? [...(now || []), op.value] : now.filter((x) => x !== op.value);
          set(f.name, now);
        },
      }), h('span', op.label));
    }));
  };

  switch (f.type) {
    case 'textarea':
      return wrap(h('textarea', { ...common, rows: 3, maxlength: f.maxLength, value: v || '', oninput: (e) => set(f.name, e.target.value.trim()) }));
    case 'number': {
      const input = h('input', { ...common, type: 'number', inputmode: 'decimal', min: f.min, max: f.max, step: f.step || 1, value: v == null ? '' : String(v),
        oninput: (e) => set(f.name, e.target.validity.badInput ? NaN : e.target.value === '' ? '' : Number(e.target.value)) });
      return wrap(input, f.timer && breathTimer(input));
    }
    case 'date':
      return wrap(h('input', { ...common, type: 'date', max: f.notFuture ? today() : undefined, value: v || '', onchange: (e) => set(f.name, e.target.value) }));
    case 'birth':
      return birthField(f, id, group, data, set);
    case 'select':
      return wrap(h('select', { ...common, onchange: (e) => set(f.name, e.target.value) },
        h('option', { value: '' }, f.required ? 'Choose one' : 'None'), f.options.map((op) => h('option', { value: op.value, selected: op.value === v }, op.label))));
    case 'choice': return group(chips('radio'));
    case 'multi': return group(chips('checkbox'));
    case 'check':
      return h('div.field', { 'data-field': f.name }, h('label.chip.block', h('input', { ...common, type: 'checkbox', checked: v === true, onchange: (e) => set(f.name, e.target.checked) }), h('span', f.label)), hint, error);
    case 'gps': return group(gpsField(f, data, set));
    case 'photo': return group(photoField(f, data, set));
    default: {
      const dl = o.suggest && o.suggest[f.name];
      return wrap(h('input', { ...common, type: f.type === 'phone' ? 'tel' : 'text', maxlength: f.maxLength, value: v || '', list: dl && `${id}l`, oninput: (e) => set(f.name, e.target.value.trim()) }),
        dl && h('datalist', { id: `${id}l` }, dl.map((x) => h('option', { value: x }))));
    }
  }
}

function birthField(f, id, group, data, set) {
  const text = h('p.hint', data.dob ? ageText(data.dob, today()) : '');
  const show = () => { text.textContent = data.dob ? `${ageText(data.dob, today())} old` : ''; };
  const date = h('input', { type: 'date', id, max: today(), 'aria-label': 'Date of birth', value: data.dob && !data.dobEstimated ? data.dob : '',
    onchange: (e) => { data.dobEstimated = false; num.value = ''; set('dob', e.target.value); show(); } });
  const num = h('input', { type: 'number', min: 0, max: 120, inputmode: 'numeric', 'aria-label': 'Age', oninput: guess });
  const unit = h('select', { 'aria-label': 'Years or months', onchange: guess }, h('option', { value: 'y' }, 'years'), h('option', { value: 'm' }, 'months'));
  if (data.dob && data.dobEstimated) num.value = Math.floor(monthsBetween(data.dob, today()) / 12);
  function guess() {
    if (num.value === '') return;
    const n = Number(num.value);
    date.value = '';
    data.dobEstimated = true;
    set('dob', n >= 0 && n <= 120 ? addDays(today(), -Math.round(unit.value === 'y' ? n * 365.25 + 182 * (n > 4) : n * 30.44)) : '');
    show();
  }
  return group(date, h('p.hint', 'Date not known? Enter the age.'), h('div.pair', num, unit), text);
}

function gpsField(f, data, set) {
  const out = h('p.hint');
  const show = () => { const g = data[f.name]; out.textContent = g ? `Saved: ${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}${g.acc ? ` (within ${g.acc} m)` : ''}` : 'Stand outside with open sky. This works without network.'; };
  const b = button('', data[f.name] ? 'Get location again' : 'Get location', () => busy(b, () => new Promise((ok) => {
    if (!navigator.geolocation) { out.textContent = 'This phone cannot give a location.'; ok(); return; }
    out.textContent = 'Looking for your location. This can take a minute.';
    navigator.geolocation.getCurrentPosition((p) => {
      set(f.name, { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) });
      show();
      ok();
    }, (e) => {
      out.textContent = e.code === 1 ? 'Location is not allowed. Turn it on in the phone settings for this app.' : 'No location found. Go outside and try again, or save without it.';
      ok();
    }, { enableHighAccuracy: true, timeout: 60000, maximumAge: 30000 });
  })), 'pin');
  show();
  return [b, out];
}

/** Makes the photo small enough for a slow link: longest side 800 px, about 60 KB. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const scale = Math.min(1, 800 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    // Drawing again also drops the hidden camera data (place, time, phone model).
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.6, 0.4, 0.25]) {
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
      if (blob && (blob.size < 120000 || q === 0.25)) return new Uint8Array(await new Response(blob).arrayBuffer());
    }
  } finally { URL.revokeObjectURL(url); }
  return null;
}

function photoField(f, data, set) {
  const view = h('div');
  const show = async () => {
    const id = data[f.name];
    view.replaceChildren();
    if (!id) return;
    const img = await photoImg(id);
    view.replaceChildren(img, button('', 'Remove photo', () => { set(f.name, ''); show(); }));
  };
  const input = h('input.hide', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-label': 'Take photo', onchange: async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    try {
      const bytes = await shrink(file);
      const id = uuid();
      await store.putPhoto(id, bytes, false);
      set(f.name, id);
      await show();
    } catch (e) { toast(e && e.friendly ? e.friendly : 'The photo could not be used. Try again.', true); }
  } });
  if (data[f.name]) show();
  return [button('', 'Take photo', () => input.click(), 'camera'), input, view];
}

export async function photoImg(id) {
  let bytes = await store.getPhoto(id).catch(() => null);
  if (!bytes) {
    try {
      const { api } = await import('./sync.js');
      bytes = await api('GET', `photos/${id}`, null, { binary: true });
    } catch { return h('p.hint', 'Photo not on this phone. Connect to see it.'); }
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  return h('img.photo', { src: url, alt: 'Photo in this record', onload: () => URL.revokeObjectURL(url) });
}

/** One-minute timer for counting breaths. */
function breathTimer(input) {
  let left = 0;
  let t;
  const b = button('', 'Start 1 minute timer', () => {
    clearInterval(t);
    if (left > 0) { left = 0; b.textContent = 'Start 1 minute timer'; return; }
    const end = Date.now() + 60000;
    left = 60;
    b.textContent = 'Count now: 60';
    t = setInterval(() => {
      left = Math.ceil((end - Date.now()) / 1000);
      if (left > 0) { b.textContent = `Count now: ${left}`; return; }
      clearInterval(t);
      left = 0;
      b.textContent = 'Time is up. Enter the number.';
      if (navigator.vibrate) navigator.vibrate(600);
      input.focus();
    }, 250);
  });
  return b;
}
