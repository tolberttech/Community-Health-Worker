// Every form in the app is described here once. The phone draws forms from this file and
// the server validates against the same file, so the two can never disagree.
//
// Field: { name, label, type, options?, required?, showIf?, min?, max?, maxLength?, hint?, by? }
//   showIf(data, ctx) hides a question that does not apply. Hidden answers are not saved.
//   by: 'supervisor' marks a field only the supervisor may write.
//   system: true marks a field the app fills in; it is never drawn on a form.
import { isUuid, isDay } from './util.js';

const opts = (...pairs) => pairs.map((p) => (Array.isArray(p) ? { value: p[0], label: p[1] } : { value: p, label: p }));
const YESNO = opts(['yes', 'Yes'], ['no', 'No']);
const ref = (name, extra = {}) => ({ name, type: 'ref', system: true, ...extra });

export const COUNTIES = ['Bomi', 'Bong', 'Gbarpolu', 'Grand Bassa', 'Grand Cape Mount', 'Grand Gedeh', 'Grand Kru',
  'Lofa', 'Margibi', 'Maryland', 'Montserrado', 'Nimba', 'River Cess', 'River Gee', 'Sinoe'];

export const DANGER_CHILD = opts(
  ['convulsions', 'Convulsions (jerking)'],
  ['cannot_drink', 'Cannot drink or breastfeed'],
  ['vomits_all', 'Vomits everything'],
  ['chest_indrawing', 'Chest pulls in when breathing'],
  ['sleepy', 'Very sleepy or will not wake'],
  ['swollen_feet', 'Swelling of both feet'],
  ['blood_stool', 'Blood in stool'],
);
export const DANGER_MOTHER = opts(
  ['bleeding', 'Bleeding from the vagina'],
  ['headache_vision', 'Bad headache or blurred vision'],
  ['fits', 'Fits (convulsions)'],
  ['swollen_face_hands', 'Swollen face or hands'],
  ['bad_belly_pain', 'Bad belly pain'],
  ['fever', 'Fever'],
  ['baby_not_moving', 'Baby not moving'],
  ['water_broke', 'Water broke early'],
  ['breathing', 'Hard to breathe'],
);
export const DANGER_NEWBORN = opts(
  ['not_feeding', 'Not feeding well'],
  ['convulsions', 'Convulsions (jerking)'],
  ['fast_breathing', 'Fast breathing'],
  ['chest_indrawing', 'Chest pulls in when breathing'],
  ['hot', 'Body too hot'],
  ['cold', 'Body too cold'],
  ['not_moving', 'Moves only a little or not at all'],
  ['yellow', 'Yellow eyes, palms or soles'],
  ['cord', 'Cord red or draining pus'],
);
export const DANGER_ADULT = opts(
  ['unconscious', 'Fainted or will not wake'],
  ['convulsions', 'Convulsions (jerking)'],
  ['breathing', 'Hard to breathe'],
  ['bleeding', 'Bleeding that will not stop'],
  ['cannot_drink', 'Cannot drink'],
  ['blood_stool', 'Blood in stool'],
);
const DANGER_LABELS = {};
for (const o of [...DANGER_CHILD, ...DANGER_MOTHER, ...DANGER_NEWBORN, ...DANGER_ADULT]) {
  DANGER_LABELS[o.value] = DANGER_LABELS[o.value] || o.label;
}
export const dangerLabel = (v) => DANGER_LABELS[v] || v;

// Conditions a health worker reports to the supervisor the same day.
export const PRIORITY = opts(
  ['bleeding_fever', 'Fever with bleeding (Ebola or Lassa sign)'],
  ['rash_fever', 'Fever with rash (measles sign)'],
  ['mpox', 'Skin sores or blisters (mpox sign)'],
  ['watery_diarrhoea', 'Bad watery diarrhoea (cholera sign)'],
  ['weak_limb', 'Sudden weak arm or leg (polio sign)'],
  ['stiff_neck', 'Fever with stiff neck (meningitis sign)'],
  ['yellow_eyes', 'Fever with yellow eyes (yellow fever sign)'],
  ['newborn_tetanus', 'Newborn stiff, cannot suck (tetanus sign)'],
  ['animal_bite', 'Bite from dog or other animal (rabies risk)'],
  ['maternal_death', 'Woman died in pregnancy, birth or after'],
  ['newborn_death', 'Newborn baby died'],
  ['unknown_cluster', 'Many people sick or dead, cause not known'],
  ['animal_deaths', 'Many animals sick or dead'],
);
const PRIORITY_LABELS = Object.fromEntries(PRIORITY.map((o) => [o.value, o.label]));
export const priorityLabel = (v) => PRIORITY_LABELS[v] || v;

export const VACCINE_FIELD_OPTIONS = opts(['BCG', 'BCG'], ['OPV0', 'Polio 0'],
  ['OPV1', 'Polio 1'], ['PENTA1', 'Penta 1'], ['PCV1', 'PCV 1'], ['ROTA1', 'Rota 1'],
  ['OPV2', 'Polio 2'], ['PENTA2', 'Penta 2'], ['PCV2', 'PCV 2'], ['ROTA2', 'Rota 2'],
  ['OPV3', 'Polio 3'], ['PENTA3', 'Penta 3'], ['PCV3', 'PCV 3'], ['IPV', 'IPV'],
  ['MCV1', 'Measles 1'], ['YF', 'Yellow fever'], ['TCV', 'Typhoid'], ['MCV2', 'Measles 2']);

const notes = { name: 'notes', label: 'Notes', type: 'textarea', maxLength: 1000 };
const photo = { name: 'photo', label: 'Photo', type: 'photo', hint: 'Ask permission before you take a photo.' };
const gps = { name: 'gps', label: 'GPS location', type: 'gps' };
const day = (label = 'Date') => ({ name: 'date', label, type: 'date', required: true, notFuture: true });

const kindIs = (...k) => (d) => k.includes(d.kind);
const under5 = (d, c) => c.ageMonths != null && c.ageMonths < 60;
const newborn = (d, c) => c.ageMonths != null && c.ageMonths < 2;

export const TYPES = {
  household: {
    title: 'Household',
    fields: [
      { name: 'head', label: 'Name of household head', type: 'text', required: true, maxLength: 80 },
      { name: 'community', label: 'Town or village', type: 'text', required: true, maxLength: 80 },
      { name: 'landmark', label: 'Landmark or directions', type: 'text', maxLength: 160 },
      { name: 'phone', label: 'Phone number', type: 'phone' },
      gps,
      { name: 'water', label: 'Drinking water comes from', type: 'choice', options: opts(['pump', 'Hand pump'], ['protected', 'Protected well'], ['open', 'Open well or creek'], ['bought', 'Bought water'], ['other', 'Other']) },
      { name: 'toilet', label: 'Has a toilet or latrine?', type: 'choice', options: YESNO },
      { name: 'handwash', label: 'Has a hand washing place with soap?', type: 'choice', options: YESNO },
      { name: 'nets', label: 'Number of mosquito nets in use', type: 'number', min: 0, max: 50 },
      photo, notes,
      { name: 'consent', label: 'The household agrees that I keep their information for their health care', type: 'check', required: true },
      { name: 'date', type: 'date', system: true },
    ],
  },

  patient: {
    title: 'Person',
    fields: [
      ref('householdId', { required: true }),
      { name: 'name', label: 'Full name', type: 'text', required: true, maxLength: 80 },
      { name: 'sex', label: 'Sex', type: 'choice', required: true, options: opts(['f', 'Female'], ['m', 'Male']) },
      { name: 'dob', label: 'Date of birth', type: 'birth', required: true, notFuture: true },
      { name: 'dobEstimated', type: 'check', system: true },
      { name: 'phone', label: 'Phone number', type: 'phone' },
      { name: 'motherId', label: 'Mother', type: 'ref', system: true },
      { name: 'longTerm', label: 'Long-term illness', type: 'multi', hint: 'Only record what the person agrees to share.',
        options: opts(['pressure', 'High blood pressure'], ['sugar', 'Diabetes (sugar)'], ['tb', 'TB'], ['epilepsy', 'Epilepsy'], ['sickle', 'Sickle cell'], ['disability', 'Disability'], ['other', 'Other']) },
      { name: 'status', label: 'This person', type: 'choice', editOnly: true, options: opts(['active', 'Lives here'], ['moved', 'Moved away'], ['died', 'Died']) },
      photo, notes,
      { name: 'date', type: 'date', system: true },
    ],
  },

  pregnancy: {
    title: 'Pregnancy',
    fields: [
      ref('patientId', { required: true }),
      { name: 'date', label: 'Date registered', type: 'date', system: true },
      { name: 'lmp', label: 'First day of last period', type: 'date', required: true, notFuture: true, hint: 'If she is not sure, choose the closest date.' },
      { name: 'gravida', label: 'Number of pregnancies, with this one', type: 'number', min: 1, max: 20 },
      { name: 'risks', label: 'Problems before or now', type: 'multi', options: opts(['csection', 'Birth by operation before'], ['bleeding', 'Heavy bleeding at birth before'], ['stillbirth', 'Baby born dead before'], ['pressure', 'High blood pressure'], ['twins', 'Twins'], ['teen', 'Mother under 18']) },
      { name: 'birthPlan', label: 'Birth plan', type: 'multi', options: opts(['facility', 'Will deliver at health facility'], ['transport', 'Transport arranged'], ['money', 'Money saved'], ['companion', 'Someone will go with her'], ['blood', 'Blood donor found']) },
      notes,
      { name: 'status', type: 'choice', system: true, options: opts('active', 'delivered', 'ended') },
      { name: 'deliveryDate', type: 'date', system: true, notFuture: true },
      { name: 'deliveryPlace', type: 'choice', system: true, options: opts('facility', 'home', 'way') },
      { name: 'outcome', type: 'choice', system: true, options: opts('live', 'stillbirth', 'loss') },
      { name: 'motherOk', type: 'choice', system: true, options: opts('yes', 'no', 'died') },
    ],
  },

  visit: {
    title: 'Visit',
    fields: [
      ref('householdId'), ref('patientId'), ref('pregnancyId'), ref('caseId'),
      { name: 'kind', type: 'choice', required: true, system: true, options: opts(['routine', 'Home visit'], ['anc', 'Pregnancy visit'], ['pnc', 'After-birth visit'], ['child', 'Child health visit'], ['followup', 'Sick person follow-up']) },
      day('Visit date'),
      { name: 'found', label: 'Did you meet the person?', type: 'choice', required: true, options: opts(['yes', 'Yes'], ['away', 'Not at home'], ['refused', 'Refused']) },
      { name: 'clinicAnc', label: 'Number of clinic pregnancy visits so far', type: 'number', min: 0, max: 20, showIf: kindIs('anc') },
      { name: 'bedNet', label: 'Slept under a mosquito net last night?', type: 'choice', options: YESNO, showIf: kindIs('anc', 'child', 'pnc', 'routine') },
      { name: 'ironFolic', label: 'Taking iron and folic acid?', type: 'choice', options: YESNO, showIf: kindIs('anc', 'pnc') },
      { name: 'iptp', label: 'Malaria prevention doses taken (IPTp)', type: 'number', min: 0, max: 10, showIf: kindIs('anc') },
      { name: 'dangerMother', label: 'Danger signs in the mother', type: 'multi', options: DANGER_MOTHER, danger: true, showIf: kindIs('anc', 'pnc') },
      { name: 'dangerNewborn', label: 'Danger signs in the baby', type: 'multi', options: DANGER_NEWBORN, danger: true, showIf: (d, c) => d.kind === 'pnc' || (d.kind === 'child' && newborn(d, c)) },
      { name: 'breastfeeding', label: 'Baby takes breast milk only?', type: 'choice', options: YESNO, showIf: (d, c) => d.kind === 'pnc' || (d.kind === 'child' && c.ageMonths < 6) },
      { name: 'muac', label: 'Arm tape (MUAC) in mm', type: 'number', min: 60, max: 260, hint: 'For children 6 months to 5 years.', showIf: (d, c) => (d.kind === 'child' || d.kind === 'followup') && c.ageMonths >= 6 && c.ageMonths < 60 },
      { name: 'swollenFeet', label: 'Swelling of both feet?', type: 'choice', options: YESNO, showIf: (d, c) => d.kind === 'child' && c.ageMonths < 60 },
      { name: 'weight', label: 'Weight in kg', type: 'number', min: 0.5, max: 200, step: 0.1, showIf: kindIs('child', 'pnc') },
      { name: 'vaccines', label: 'Vaccines marked on the card', type: 'multi', options: VACCINE_FIELD_OPTIONS, hint: 'Tick every vaccine the card shows.', showIf: (d, c) => d.kind === 'child' && c.ageMonths < 60 },
      { name: 'condition', label: 'How is the person now?', type: 'choice', required: true, options: opts(['better', 'Better'], ['same', 'Same'], ['worse', 'Worse'], ['died', 'Died']), showIf: (d) => d.kind === 'followup' && d.found === 'yes' },
      { name: 'medicine', label: 'Finished the medicine?', type: 'choice', options: opts(['yes', 'Yes'], ['taking', 'Still taking'], ['no', 'No']), showIf: kindIs('followup') },
      { name: 'taught', label: 'Health talks given', type: 'multi', options: opts(['malaria', 'Malaria'], ['handwash', 'Hand washing'], ['nutrition', 'Good food'], ['vaccines', 'Vaccines'], ['danger', 'Danger signs'], ['planning', 'Family planning'], ['breastfeeding', 'Breastfeeding'], ['water', 'Safe water']) },
      { name: 'nextDate', label: 'Next visit date', type: 'date' },
      gps, photo, notes,
      { name: 'level', type: 'choice', system: true, options: opts('ok', 'watch', 'urgent') },
    ],
  },

  case: {
    title: 'Sick person',
    fields: [
      ref('patientId', { required: true }),
      day('Date seen'),
      { name: 'symptoms', label: 'What is wrong?', type: 'multi', required: true, options: opts(['fever', 'Fever'], ['cough', 'Cough'], ['diarrhoea', 'Diarrhoea (running stomach)'], ['vomiting', 'Vomiting'], ['rash', 'Rash'], ['pain', 'Pain'], ['injury', 'Injury'], ['other', 'Other']) },
      { name: 'feverDays', label: 'Days with fever', type: 'number', min: 0, max: 365, showIf: (d) => has(d.symptoms, 'fever') },
      { name: 'rdt', label: 'Malaria test (RDT)', type: 'choice', options: opts(['pos', 'Positive'], ['neg', 'Negative'], ['none', 'Not done']), showIf: (d) => has(d.symptoms, 'fever') },
      { name: 'coughDays', label: 'Days with cough', type: 'number', min: 0, max: 365, showIf: (d) => has(d.symptoms, 'cough') },
      { name: 'breaths', label: 'Breaths in 1 minute', type: 'number', min: 5, max: 150, hint: 'Count for a full minute while the child is calm.', showIf: (d, c) => has(d.symptoms, 'cough') && under5(d, c), timer: true },
      { name: 'diarrhoeaDays', label: 'Days with diarrhoea', type: 'number', min: 0, max: 365, showIf: (d) => has(d.symptoms, 'diarrhoea') },
      { name: 'dangerNewborn', label: 'Danger signs', type: 'multi', options: DANGER_NEWBORN, danger: true, showIf: newborn },
      { name: 'dangerChild', label: 'Danger signs', type: 'multi', options: DANGER_CHILD, danger: true, showIf: (d, c) => under5(d, c) && !newborn(d, c) },
      { name: 'dangerMother', label: 'Pregnancy danger signs', type: 'multi', options: DANGER_MOTHER, danger: true, showIf: (d, c) => c.pregnant },
      { name: 'dangerAdult', label: 'Danger signs', type: 'multi', options: DANGER_ADULT, danger: true, showIf: (d, c) => !under5(d, c) },
      { name: 'muac', label: 'Arm tape (MUAC) in mm', type: 'number', min: 60, max: 260, showIf: (d, c) => c.ageMonths >= 6 && c.ageMonths < 60 },
      { name: 'priority', label: 'Sign of a disease to report today?', type: 'select', options: PRIORITY.slice(0, 9), hint: 'Leave empty if none.' },
      { name: 'treatment', label: 'Care you gave', type: 'multi', hint: 'Follow your job aid for medicine and dose.', options: opts(['act', 'Malaria medicine (ACT)'], ['ors', 'ORS'], ['zinc', 'Zinc'], ['amoxicillin', 'Amoxicillin'], ['paracetamol', 'Paracetamol'], ['firstaid', 'First aid'], ['advice', 'Advice only']) },
      { name: 'followDate', label: 'Check on them again', type: 'date' },
      gps, photo, notes,
      { name: 'level', type: 'choice', system: true, options: opts('ok', 'watch', 'urgent') },
      { name: 'classes', type: 'multi', system: true, options: opts('malaria', 'pneumonia', 'diarrhoea', 'malnutrition', 'fever', 'cough', 'other') },
      { name: 'status', type: 'choice', system: true, options: opts('open', 'recovered', 'referred', 'died') },
      { name: 'ackAt', type: 'date', by: 'supervisor' },
      { name: 'ackNote', label: 'Supervisor note', type: 'textarea', maxLength: 500, by: 'supervisor' },
    ],
  },

  event: {
    title: 'Community alert',
    fields: [
      day('Date it was noticed'),
      { name: 'priority', label: 'What did you see or hear?', type: 'select', required: true, options: PRIORITY },
      { name: 'community', label: 'Town or village', type: 'text', required: true, maxLength: 80 },
      { name: 'sick', label: 'Number sick', type: 'number', min: 0, max: 10000 },
      { name: 'dead', label: 'Number dead', type: 'number', min: 0, max: 10000 },
      { name: 'called', label: 'Did you call your supervisor?', type: 'choice', options: YESNO },
      gps, photo, notes,
      { name: 'ackAt', type: 'date', by: 'supervisor' },
      { name: 'ackNote', label: 'Supervisor note', type: 'textarea', maxLength: 500, by: 'supervisor' },
    ],
  },

  referral: {
    title: 'Referral',
    fields: [
      ref('patientId', { required: true }), ref('caseId'),
      day('Date referred'),
      { name: 'urgency', label: 'How fast must they go?', type: 'choice', required: true, options: opts(['now', 'Now (emergency)'], ['today', 'Today'], ['soon', 'In the next days']) },
      { name: 'facility', label: 'Health facility', type: 'text', required: true, maxLength: 100, remember: true },
      { name: 'reason', label: 'Reason', type: 'textarea', required: true, maxLength: 500 },
      { name: 'given', label: 'Care given before leaving', type: 'text', maxLength: 200 },
      { name: 'transport', label: 'How will they travel?', type: 'choice', options: opts(['walk', 'Walk'], ['bike', 'Motorbike'], ['car', 'Car'], ['ambulance', 'Ambulance'], ['hammock', 'Carried'], ['canoe', 'Canoe'], ['none', 'No transport yet']) },
      { name: 'status', type: 'choice', system: true, shared: true, options: opts(['sent', 'Waiting to hear'], ['arrived', 'Reached facility'], ['treated', 'Treated, back home'], ['notgone', 'Did not go'], ['died', 'Died']) },
      { name: 'statusDate', type: 'date', system: true, shared: true },
      { name: 'feedback', label: 'What did the facility say?', type: 'textarea', maxLength: 500, system: true, shared: true },
    ],
  },

  session: {
    title: 'Health talk',
    fields: [
      day('Date'),
      { name: 'topic', type: 'text', required: true, system: true, maxLength: 120 },
      { name: 'place', label: 'Where?', type: 'choice', required: true, options: opts(['home', 'Home'], ['meeting', 'Town meeting'], ['school', 'School'], ['church', 'Church or mosque'], ['market', 'Market'], ['other', 'Other']) },
      { name: 'people', label: 'How many people listened?', type: 'number', required: true, min: 1, max: 5000 },
      notes,
    ],
  },

  // A job the supervisor gives to a health worker. The record belongs to the health worker.
  task: {
    title: 'Task',
    by: 'supervisor',
    fields: [
      ref('patientId'),
      { name: 'text', label: 'What should they do?', type: 'textarea', required: true, maxLength: 500 },
      { name: 'date', label: 'Do it by', type: 'date', required: true },
      { name: 'done', type: 'check', system: true, shared: true },
    ],
  },
};

// Any record can be hidden when it was entered by mistake. It is never erased.
const ARCHIVED = { name: 'archived', type: 'check', system: true };
for (const t of Object.values(TYPES)) t.fields.push(ARCHIVED);

function has(list, v) {
  return Array.isArray(list) && list.includes(v);
}

export const fieldOf = (type, name) => TYPES[type].fields.find((f) => f.name === name);

export function optionLabel(type, name, value) {
  const f = fieldOf(type, name);
  const o = f && f.options && f.options.find((x) => x.value === value);
  return o ? o.label : value || '';
}

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Returns a plain-language problem with one value, or null. */
export function checkValue(f, v, todayStr) {
  if (isEmpty(v) || (f.type === 'check' && v === false)) return f.required ? 'Please answer this question.' : null;
  switch (f.type) {
    case 'number':
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'Enter a number.';
      if (f.min != null && v < f.min) return `The lowest number allowed is ${f.min}.`;
      if (f.max != null && v > f.max) return `The highest number allowed is ${f.max}.`;
      return null;
    case 'date':
    case 'birth':
      if (!isDay(v) || v < '1900-01-01' || v > '2100-01-01') return 'Enter a real date.';
      if (f.notFuture && todayStr && v > todayStr) return 'This date has not come yet.';
      return null;
    case 'choice':
    case 'select':
      return f.options.some((o) => o.value === v) ? null : 'Choose one of the answers.';
    case 'multi':
      return Array.isArray(v) && v.length <= 40 && v.every((x) => f.options.some((o) => o.value === x)) ? null : 'Choose from the answers.';
    case 'check':
      return typeof v === 'boolean' ? null : 'Tick or leave empty.';
    case 'ref':
    case 'photo':
      return isUuid(v) ? null : 'This link is not valid.';
    case 'gps':
      return typeof v === 'object' && Math.abs(v.lat) <= 90 && Math.abs(v.lng) <= 180 && typeof v.lat === 'number' && typeof v.lng === 'number'
        && (v.acc == null || typeof v.acc === 'number') && Object.keys(v).every((k) => ['lat', 'lng', 'acc'].includes(k)) ? null : 'The location is not valid.';
    case 'phone':
      return typeof v === 'string' && /^\+?[0-9 ()-]{6,20}$/.test(v) ? null : 'Enter a phone number, like 0770 123 456.';
    default:
      if (typeof v !== 'string') return 'Enter text.';
      if (v.length > (f.maxLength || 500)) return `Use ${f.maxLength || 500} letters or fewer.`;
      return null;
  }
}

/** Checks a whole form. Returns { fieldName: problem } for visible fields only. */
export function checkForm(type, data, ctx, todayStr) {
  const errors = {};
  for (const f of TYPES[type].fields) {
    if (f.showIf && !f.showIf(data, ctx || {})) continue;
    if (f.by === 'supervisor') continue;
    const e = checkValue(f, data[f.name], todayStr);
    if (e) errors[f.name] = e;
  }
  return errors;
}
