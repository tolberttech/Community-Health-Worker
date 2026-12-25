// Drives the real app in a phone-sized browser, with and without network.
// The three flows share nothing, so they run at the same time.
// Needs Playwright. Set SHOTS=<folder> to also save screenshots.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seedDemo, DEMO_PASSWORD } from '../server/seed-demo.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();

/** Runs one flow against its own server, database and phones. */
async function flow(title, run) {
const db = openDb(':memory:');
await seedDemo(db);
const problems = [];
const app = createApp(db, { log: (e) => problems.push(String(e.stack)) });
await new Promise((ok) => { app.listen(0, '127.0.0.1', ok); });
const url = `http://localhost:${app.address().port}/`;
const pages = [];
const step = (s) => console.log(`- [${title}] ${s}`);
async function phone(size = { width: 360, height: 640 }) {
  const ctx = await browser.newContext({ viewport: size, geolocation: { latitude: 7.01, longitude: -9.49, accuracy: 6 }, permissions: ['geolocation'] });
  ctx.setDefaultTimeout(10000);
  const page = await ctx.newPage();
  pages.push(page);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  return { ctx, page };
}
const shot = async (page, name) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(wide <= 0, `${name} scrolls sideways by ${wide}px`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
async function login(page, user, password = DEMO_PASSWORD) {
  await page.fill('#username', user);
  await page.fill('#password', password);
  await page.click('form button[type=submit]');
}
const chip = (page, text) => page.locator('.chip:visible', { hasText: text }).first().click();
const syncTap = (page) => Promise.all([page.waitForResponse((r) => r.url().endsWith('/api/sync')), page.click('header .sync')]);
const waitSent = (page) => page.locator('header .sync', { hasText: 'All sent' }).waitFor();

try {
  await run({ db, url, phone, shot, login, chip, waitSent, syncTap, step });
  assert.deepEqual(problems, []);
} catch (e) {
  console.error(`FAILED [${title}]`, e, 'Browser errors:', problems);
  process.exitCode = 1;
  if (process.env.SHOTS) for (const [i, pg] of pages.entries()) await pg.screenshot({ path: `${process.env.SHOTS}/fail-${title}-${i}.png` }).catch(() => {});
}
for (const pg of pages) await pg.context().close();
app.closeAllConnections();
app.close();
db.close();
}

async function field({ db, url, phone, shot, login, chip, waitSent, syncTap, step }) {
  const a = await phone();
  const p = a.page;
  await p.goto(url);
  await shot(p, '01-login');
  await login(p, 'demo.chw');
  await p.locator('.hello').waitFor();
  await waitSent(p);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.waitForFunction(() => navigator.serviceWorker.controller);
  await p.locator('main .row').first().waitFor();
  await shot(p, '02-today');
  step('first login and download');

  await a.ctx.setOffline(true);
  await p.reload();
  await login(p, 'demo.chw', 'wrong-password');
  await p.locator('.error', { hasText: 'not correct' }).waitFor();
  await login(p, 'demo.chw');
  await p.locator('.hello').waitFor();
  step('opens with no network; wrong password is refused');

  await p.click('text=New household');
  await p.fill('[name=head]', 'Test Family');
  await p.click('text=Get location');
  await p.locator('text=Saved: 7.01').waitFor();
  await p.click('text=Save household');
  await p.locator('.error', { hasText: 'Please answer' }).waitFor();
  await chip(p, 'The household agrees');
  await shot(p, '03-household-form');
  await p.click('text=Save household');
  await p.locator('h1', { hasText: 'Test Family' }).waitFor();
  await p.click('text=Add person');
  await p.fill('[name=name]', 'Test Child');
  await chip(p, 'Female');
  await p.fill('[aria-label=Age]', '2');
  await p.waitForTimeout(700);
  await p.reload();
  await login(p, 'demo.chw');
  await p.locator('text=We kept your unfinished form').waitFor();
  assert.equal(await p.inputValue('[name=name]'), 'Test Child');
  await p.click('text=Save person');
  await p.locator('h1', { hasText: 'Test Child' }).waitFor();
  await p.locator('.lead', { hasText: '2 years (about)' }).waitFor();
  await shot(p, '04-person');
  step('household and person saved offline; draft survives a restart');

  await p.click('text=Sick today');
  await chip(p, 'Fever');
  await chip(p, 'Cough');
  await p.fill('[name=breaths]', '45');
  await p.locator('li:has-text("Fast breathing")').waitFor();
  await chip(p, 'Convulsions');
  await p.locator('.result.urgent', { hasText: 'Refer now' }).waitFor();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await p.setInputFiles('input[type=file]', { name: 'x.png', mimeType: 'image/png', buffer: png });
  await p.locator('img.photo').waitFor();
  await shot(p, '05-sick-form');
  await p.locator('form button[type=submit]').click();
  await p.locator('text=Tell your supervisor').waitFor();
  assert.match(await p.locator('a[href^="tel:"]').first().getAttribute('href'), /0770000001/);
  assert.ok(!/Test/.test(decodeURIComponent(await p.locator('a[href^="sms:"]').getAttribute('href'))), 'SMS has no patient name');
  await shot(p, '06-urgent');
  await p.click('text=Refer now');
  await p.fill('[name=facility]', 'Demo Clinic');
  await p.click('text=Save referral');
  await p.locator('text=What happened?').waitFor();
  await p.locator('header .sync', { hasText: 'to send' }).waitFor();
  step('danger signs, photo and referral saved offline');

  const plain = await p.evaluate(async () => {
    let all = '';
    for (const { name } of await indexedDB.databases()) {
      const d = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
      for (const s of d.objectStoreNames) for (const v of await new Promise((ok) => { const r = d.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); })) all += v.box ? new TextDecoder('latin1').decode(v.box) : JSON.stringify(v);
      d.close();
    }
    return { size: all.length, leak: /Test Child|Sample|Demo Town/.test(all) };
  });
  assert.ok(plain.size > 10000);
  assert.equal(plain.leak, false, 'no readable names in phone storage');
  step('phone storage has no readable names');

  assert.equal(db.get("SELECT COUNT(*) n FROM records WHERE data LIKE '%Test Child%'").n, 0);
  await a.ctx.setOffline(false);
  await waitSent(p);
  assert.equal(db.get("SELECT COUNT(*) n FROM records WHERE data LIKE '%Test Child%'").n, 1);
  for (let i = 0; i < 50 && !db.get('SELECT 1 FROM photos'); i += 1) await p.waitForTimeout(100);
  assert.equal(db.get('SELECT COUNT(*) n FROM photos').n, 1);
  step('records and photo sent when network returns');

  for (const [path, name] of [['people', '07-people'], ['referrals', '08-referrals'], ['talks', '09-talks'], ['more', '10-more'], ['event/new', '11-alert-form']]) {
    await p.goto(`${url}#/${path}`);
    await p.waitForTimeout(200);
    await shot(p, name);
  }

  // Supervisor.
  const b = await phone();
  await b.page.goto(url);
  await login(b.page, 'demo.supervisor');
  await b.page.locator('.tiles').first().waitFor();
  await waitSent(b.page);
  await b.page.goto(`${url}#/more`);
  await b.page.goto(`${url}#/`);
  await b.page.locator('.cols').waitFor();
  await shot(b.page, '20-dashboard');
  await b.page.click('nav >> text=Alerts');
  await shot(b.page, '21-alerts');
  await b.page.locator('.row', { hasText: 'Test Child' }).first().click();
  await b.page.locator('img.photo').waitFor();
  await b.page.fill('#ack', 'Clinic knows. Go with them.');
  await b.page.click('text=I have seen this');
  await b.page.locator('text=Supervisor saw this').waitFor();
  assert.equal(await b.page.locator('text=Entered by mistake').count(), 0);
  await waitSent(b.page);
  await b.page.goto(`${url}#/task/new`);
  await b.page.selectOption('#worker', { label: 'Hawa Demo' });
  await b.page.fill('[name=text]', 'Bring the register');
  await b.page.click('text=Send task');
  await b.page.locator('.row', { hasText: 'Bring the register' }).waitFor();
  await syncTap(b.page);
  await waitSent(b.page);
  await p.goto(`${url}#/`);
  await syncTap(p);
  await p.locator('.row', { hasText: 'Bring the register' }).waitFor();
  step('supervisor answers the alert and sends a task to the phone');

}

async function mothers({ url, phone, shot, login, chip, waitSent, syncTap, step }) {
  const { page: p } = await phone();
  await p.goto(url);
  await login(p, 'demo.chw');
  await waitSent(p);
  await p.goto(`${url}#/household/new`);
  await p.fill('[name=head]', 'Test Family');
  await chip(p, 'The household agrees');
  await p.click('text=Save household');
  await p.locator('h1', { hasText: 'Test Family' }).waitFor();
  // Pregnancy, birth, newborn.
  await p.goto(`${url}#/people`);
  await p.click('text=Households');
  await p.fill('input[type=search]', 'test family');
  await p.click('.row');
  await p.click('text=Add person');
  await p.fill('[name=name]', 'Test Mother');
  await chip(p, 'Female');
  await p.fill('[aria-label=Age]', '25');
  await p.click('text=Save person');
  await p.click('text=Record pregnancy');
  const lmp = new Date(Date.now() - 270 * 86400000).toISOString().slice(0, 10);
  await p.fill('[name=lmp]', lmp);
  await p.click('text=Save pregnancy');
  await p.locator('text=38 weeks').first().waitFor();
  await p.click('text=Pregnancy visit');
  await p.fill('[name=clinicAnc]', '4');
  await shot(p, '12-pregnancy-visit');
  await p.click('text=Save visit');
  await p.click('text=Record birth');
  await chip(p, 'Baby born alive');
  await p.fill('[name=deliveryDate]', new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10));
  await chip(p, 'Health facility');
  await chip(p, 'She is well');
  await p.locator('form button[type=submit]').click();
  await p.locator('h1', { hasText: 'Register the new baby' }).waitFor();
  await p.fill('[name=name]', 'Test Baby');
  await chip(p, 'Male');
  await p.click('text=Save person');
  await p.locator('text=Mother:').waitFor();
  await p.locator('text=Due: BCG, Polio 0').waitFor();
  await p.goto(`${url}#/`);
  await p.locator('.row', { hasText: 'After-birth visit, day 1' }).first().waitFor();
  await waitSent(p);
  step('pregnancy, birth and newborn follow-up');

  const wide = await phone({ width: 1200, height: 800 });
  await wide.page.goto(url);
  await login(wide.page, 'demo.supervisor');
  await wide.page.locator('.cols').waitFor();
  await shot(wide.page, '22-dashboard-wide');

}

async function accounts({ db, url, phone, shot, login, chip, waitSent, syncTap, step }) {
  // Admin adds a worker, who logs in and picks a password.
  const c = await phone();
  await c.page.goto(url);
  await login(c.page, 'demo.admin');
  await c.page.locator('.tiles').first().waitFor();
  await c.page.click('nav >> text=Accounts');
  await c.page.locator('.row').first().waitFor();
  await shot(c.page, '30-accounts');
  await c.page.click('text=Add account');
  await c.page.fill('#name', 'New Worker');
  await c.page.fill('#username', 'new.worker');
  await c.page.selectOption('#supervisorId', { label: 'Demo Supervisor' });
  await c.page.click('form button[type=submit]');
  const temp = await c.page.locator('.code').textContent();
  const d = await phone();
  await d.page.goto(url);
  await login(d.page, 'new.worker', temp);
  await d.page.fill('#next', 'river-stone-91');
  await d.page.fill('#again', 'river-stone-91');
  await d.page.click('text=Save new password');
  await d.page.locator('.hello').waitFor();
  await waitSent(d.page);
  await d.page.goto(`${url}#/more`);
  await d.page.click('text=Lock now');
  await login(d.page, 'new.worker', 'river-stone-91');
  await d.page.locator('h1', { hasText: 'New Worker' }).waitFor();
  step('admin adds an account; new password works');

  // Admin resets the password: the phone keeps unsent work after the old password is given.
  await d.ctx.setOffline(true);
  await d.page.goto(`${url}#/household/new`);
  await d.page.fill('[name=head]', 'Kept Family');
  await d.page.fill('[name=community]', 'Demo Town D');
  await chip(d.page, 'The household agrees');
  await d.page.click('text=Save household');
  await d.page.locator('h1', { hasText: 'Kept Family' }).waitFor();
  await c.page.goto(`${url}#/users`);
  await c.page.click('.row:has-text("New Worker")');
  await c.page.click('text=New temporary password');
  const temp2 = await c.page.locator('.code').textContent();
  await d.ctx.setOffline(false);
  await d.page.locator('header .sync', { hasText: 'Log in again' }).click();
  await login(d.page, 'new.worker', temp2);
  await d.page.locator('text=1 record was not sent yet').waitFor();
  await d.page.fill('#old', 'river-stone-91');
  await d.page.click('text=Open my records');
  await d.page.fill('#next', 'river-stone-92');
  await d.page.fill('#again', 'river-stone-92');
  await d.page.click('text=Save new password');
  await waitSent(d.page);
  assert.equal(db.get("SELECT COUNT(*) n FROM records WHERE data LIKE '%Kept Family%'").n, 1);
  step('password reset does not lose unsent records');

  await d.page.locator('.hello').waitFor();
  await c.page.goto(`${url}#/users`);
  await c.page.click('.row:has-text("New Worker")');
  await c.page.click('text=Turn account off');
  await c.page.locator('text=Hand over their households').waitFor();
  await shot(c.page, '31-account');
  await d.page.click('header .sync');
  await d.page.locator('text=This account is turned off').waitFor();
  const left = await d.page.evaluate(async () => (await indexedDB.databases()).map((x) => x.name));
  assert.deepEqual(left, ['chw-vaults']);
  step('turned-off account is erased from the phone');
  await c.page.goto(`${url}#/audit`);
  await c.page.locator('td', { hasText: 'Turned account off' }).waitFor();
  await shot(c.page, '32-activity');

}

await Promise.all([flow('field', field), flow('mothers', mothers), flow('accounts', accounts)]);
await browser.close();
console.log(process.exitCode ? 'FAIL' : 'PASS');
