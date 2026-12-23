// «Детальніше»: про компанію і напої (client.json → about). Включено только у тестовой карты test-drinks;
// у остальных клиентов кнопки нет. Воркер подменён (page.route): список напитков, добавление, удаление.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'test-drinks';
test.skip(!clients.includes(ID), 'нужна собранная test-drinks');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const START = [
  { id: 'd1', title: 'Classic Mead', style: 'Мед • класичний', abv: '12%', volume: '0,375 л', text: 'Класичний мед: чистий смак меду з мʼякою солодкістю.', photo: PNG },
  { id: 'd2', title: 'Cherry Melomel', style: 'Медовий меломель', abv: '7%', volume: '0,375 л', text: 'З соком стиглої вишні.', photo: '' },
];

async function mockWorker(page, { frozen = false } = {}) {
  const api = await (async () => { await page.goto(`/${ID}/`); return page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi); })();
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  let drinks = START.map(d => ({ ...d }));
  const calls = [];
  await page.route(`${api}/api/**`, async route => {
    const url = route.request().url(), action = url.split('/api/')[1].split('?')[0];
    const body = JSON.parse(route.request().postData() || '{}');
    calls.push({ action, body });
    const reply = action === 'drinks' ? { ok: true, drinks }
      : action === 'check' ? (frozen ? { ok: true, frozen: true, message: 'Ви не можете вносити зміни на карту, оскільки послугу не продовжено.' } : { ok: true, instant: true })
      : action === 'drink-add' ? (drinks.push({ id: 'd3', ...body, photo: body.photo ? PNG : '' }), { ok: true, drink: { id: 'd3', title: body.title } })
      : action === 'drink-remove' ? (drinks = drinks.filter(d => d.id !== body.id), { ok: true })
      : { ok: true };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  return calls;
}

test('гость: «Детальніше» открывает о компании и карточки напитков, закрывается', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await mockWorker(page);
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  await page.waitForTimeout(800);
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click();
  const dlg = page.locator('#aboutDlg');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('#aboutTitle')).toHaveText('Детальніше про компанію');
  await expect(dlg.locator('.lead')).toContainText('крафтова медоварня');
  await expect(dlg.locator('.facts li')).toHaveCount(3);
  await expect(dlg.locator('.drink h4')).toHaveText(['Classic Mead', 'Cherry Melomel']);
  await expect(dlg.locator('.drink').first().locator('.meta')).toHaveText(/Алк\. 12%.*0,375 л/);
  await expect(dlg.locator('.drink .del')).toHaveCount(0); // гостю удалять нечего
  await expect(dlg.locator('#drinkAdd')).toHaveCount(0);
  await page.screenshot({ path: `test-results/screenshots/about-${isMobile ? 'mobile' : 'desktop'}.png` });
  await page.locator('#aboutClose').click();
  await expect(dlg).toBeHidden();
  expect(errors).toEqual([]);
});

test('владелец: «+ Додати напій» с фото → карточка появилась; крестик убирает', async ({ page, isMobile }) => {
  const calls = await mockWorker(page);
  page.on('dialog', d => d.accept()); // confirm «Прибрати…?»
  await page.goto(`/${ID}/?edit=k`); await page.waitForFunction(() => window.__beermap);
  await page.waitForTimeout(1000);
  if (isMobile) await page.locator('#aboutMini').click(); else await page.locator('#drinkBtn').click();
  const dlg = page.locator('#aboutDlg');
  if (isMobile) await dlg.locator('#drinkAdd').click();
  await expect(dlg.locator('#dform')).toBeVisible();
  await dlg.locator('#dPhoto').setInputFiles({ name: 'mead.png', mimeType: 'image/png', buffer: Buffer.from(PNG.split(',')[1], 'base64') });
  await expect(dlg.locator('#dPhotoView img')).toBeVisible();
  await dlg.locator('#dTitle').fill('Wild Berries Sesh');
  await dlg.locator('#dStyle').fill('Легкий медовий сешн');
  await dlg.locator('#dAbv').fill('5%');
  await dlg.locator('#dVol').fill('0,33 л');
  await dlg.locator('#dText').fill('Мед із лісовими ягодами.');
  await dlg.locator('#dSave').click();
  await expect(dlg.locator('.drink h4')).toHaveText(['Classic Mead', 'Cherry Melomel', 'Wild Berries Sesh']);
  const add = calls.find(c => c.action === 'drink-add').body;
  expect(add).toMatchObject({ client: ID, key: 'k', title: 'Wild Berries Sesh', style: 'Легкий медовий сешн', abv: '5%', volume: '0,33 л' });
  expect(add.photo).toMatch(/^data:image\/jpeg;base64,/); // ужато в браузере, а не оригинал с телефона
  await dlg.locator('.drink[data-id="d1"] .del').click();
  await expect(dlg.locator('.drink h4')).toHaveText(['Cherry Melomel', 'Wild Berries Sesh']);
  expect(calls.find(c => c.action === 'drink-remove').body.id).toBe('d1');
});

test('не продлил: напитки видны, но добавлять и удалять нечем', async ({ page, isMobile }) => {
  await mockWorker(page, { frozen: true });
  await page.goto(`/${ID}/?edit=k`); await page.waitForFunction(() => window.__beermap);
  await page.waitForTimeout(1000);
  await expect(page.locator('#drinkBtn')).toBeHidden();
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click();
  await expect(page.locator('#aboutDlg .drink h4')).toHaveCount(2);
  await expect(page.locator('#aboutDlg #drinkAdd')).toHaveCount(0);
  await expect(page.locator('#aboutDlg .drink .del')).toHaveCount(0);
});

test('у клиента без about кнопки «Детальніше» нет', async ({ page }) => {
  test.skip(!clients.includes('loca-deserta'), 'нужна собранная loca-deserta');
  await page.goto('/loca-deserta/'); await page.waitForFunction(() => window.__beermap);
  await expect(page.locator('#aboutBtn')).toBeHidden();
  await expect(page.locator('#aboutMini')).toBeHidden();
  await expect(page.locator('#drinkBtn')).toBeHidden();
});

test('своя надпись на кнопке (about.button): видна на телефоне и компьютере, плашка помещается в узкий экран', async ({ page, isMobile }) => {
  test.skip(!clients.includes('luchan'), 'нужна собранная luchan');
  await page.route('**/api/drinks**', r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, drinks: START }) }));
  if (isMobile) await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/luchan/'); await page.waitForFunction(() => window.__beermap);
  const btn = page.locator(isMobile ? '#aboutMini' : '#aboutBtn');
  await expect(btn).toBeVisible(); await expect(btn).toHaveText('Наше пиво');
  if (isMobile) { const h = await page.locator('.mhead').boundingBox(); expect(h.x + h.width).toBeLessThanOrEqual(348); expect(h.height).toBeLessThan(64); }
  await btn.click(); await expect(page.locator('#aboutDlg #aboutTitle')).toHaveText("Luchan Brothers' Brewery");
});

test('статистика: «Наше пиво» считается раз за визит; владелец со своей ссылкой не накручивает', async ({ page, isMobile }) => {
  test.skip(!clients.includes('luchan'), 'нужна собранная luchan');
  await page.addInitScript(() => { window.__beermapCountAnywhere = true; navigator.sendBeacon = (u, b) => { (window.__hits ||= []).push(JSON.parse(b)); return true; }; });
  await page.route('**/api/**', r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, instant: true, drinks: START }) }));
  const seen = async url => {
    await page.goto(url); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(500);
    for (let i = 0; i < 2; i++) { await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click(); await page.locator('#aboutClose').click(); }
    return page.evaluate(() => (window.__hits || []).filter(h => h.kind === 'drinks'));
  };
  const hits = await seen('/luchan/');
  test.skip(!hits.length && !(await page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi)), 'сборка без BEERMAP_EDIT_API');
  expect(hits).toEqual([{ client: 'luchan', kind: 'drinks' }]);
  expect(await seen('/luchan/?edit=k')).toEqual([]);
});

test('крупная витрина (about.view: big): бутылки большие, логотип не сплющен, плашка помещается в 360 px', async ({ page, isMobile }) => {
  test.skip(!clients.includes('blukach'), 'нужна собранная blukach');
  await page.route('**/api/drinks**', r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, drinks: [...START, ...START] }) }));
  if (isMobile) await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/blukach/'); await page.waitForFunction(() => window.__beermap);
  if (isMobile) { const h = await page.locator('.mhead').boundingBox(); expect(h.x + h.width).toBeLessThanOrEqual(360); }
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click();
  const img = page.locator('#drinks img').first(); await expect(img).toBeVisible();
  expect((await img.boundingBox()).height).toBeGreaterThan(200);
  const [a, b] = await page.locator('#drinks .drink').evaluateAll(els => els.slice(0, 2).map(e => e.getBoundingClientRect().top));
  expect(a, 'минимум две бутылки в ряд').toBe(b);
  const k = await page.locator('#aboutBody .co img').evaluate(i => [i.clientWidth / i.clientHeight, i.naturalWidth / i.naturalHeight, getComputedStyle(i).objectFit]);
  expect(k[2] === 'contain' || Math.abs(k[0] - k[1]) < 0.05).toBe(true);
});
