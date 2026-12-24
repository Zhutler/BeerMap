// Ссылка для бара: владелец создаёт, бармен видит и меняет только свою точку.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'blukach', T = 'a1b2c3d4e5f6a1b2c3d4e5f6';
test.skip(!clients.includes(ID), 'нужна собранная blukach');
const DRINKS = ['Вирій', 'Довга історія'].map((title, i) => ({ id: `d${i}`, title, style: '', abv: '', volume: '', text: '', photo: '' }));

async function setup(page, query, { bar = 200, links = [] } = {}) {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const { api, ids } = await page.evaluate(() => ({ api: JSON.parse(document.getElementById('map-data').textContent).cfg.editApi, ids: __beermap.places.map(p => p.id) }));
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const sent = []; let taps = [];
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1].split('?')[0], body = JSON.parse(route.request().postData() || '{}'); sent.push({ action, ...body });
    if (action === 'bar' && body.drinks) taps = body.drinks.map(d => ({ place: ids[3], drink: d, at: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }) }));
    const reply = { drinks: { ok: true, drinks: DRINKS, taps, sips: [] }, bar: bar === 200 ? { ok: true, place: ids[3], taps } : { ok: false, error: 'Посилання для бару більше не діє.' }, 'bar-links': { ok: true, places: links.map(i => ids[i]) }, 'bar-link': { ok: true, token: T } }[action] || { ok: true, instant: true };
    await route.fulfill({ status: action === 'bar' ? bar : 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(reply) });
  });
  await page.goto(`/${ID}/${query}`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1500);
  return { ids, sent };
}
const open = (page, i) => page.evaluate(i => { const { places, markers, map, cluster } = __beermap; map.closePopup(); map.setView(places[i].c, 16, { animate: false });
  return new Promise(r => setTimeout(() => cluster.zoomToShowLayer(markers[i], () => { markers[i].openPopup(); r(); }), 400)); }, i);

test('бармен: сразу список своей точки, сохраняет; у чужих и у владельца ничего лишнего', async ({ page }) => {
  const { sent } = await setup(page, `?bar=${T}`); const dlg = page.locator('#aboutDlg');
  const name = await page.evaluate(() => __beermap.places[3].name);
  await expect(dlg.locator('#aboutTitle')).toHaveText(name); expect(page.url()).not.toContain(T);
  await dlg.locator('[data-pick="d1"]').click(); await dlg.locator('#tapSave').click(); await expect(dlg).toBeHidden();
  expect(sent.find(s => s.action === 'bar' && s.drinks)).toMatchObject({ bar: T, drinks: ['d1'] });
  await open(page, 3); await expect(page.locator('.pop [data-mybar]')).toBeVisible(); await expect(page.locator('.pop .taps')).toContainText('1');
  await expect(page.locator('.pop .rm')).toHaveCount(0); await expect(page.locator('#addBtn')).toBeHidden(); await expect(page.locator('#statsBtn')).toBeHidden();
  await open(page, 0); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop [data-mybar]')).toHaveCount(0); await expect(page.locator('.pop .sip')).toBeVisible();
  // зашёл потом без ссылки: окно само не выскакивает, кнопка в карточке есть
  await page.reload(); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1200); await expect(dlg).toBeHidden();
  await open(page, 3); await expect(page.locator('.pop [data-mybar]')).toBeVisible();
});
test('выключенная ссылка: понятно сказали, дальше обычная карта', async ({ page, isMobile }) => {
  await setup(page, `?bar=${T}`, { bar: 403 });
  await expect(page.locator(isMobile ? '#toast' : '#status')).toContainText('не діє'); await expect(page.locator('#aboutDlg')).toBeHidden();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('beermap-bar')))).toEqual([]);
});
test('владелец: создаёт ссылку; если уже есть – предупреждаем', async ({ page }) => {
  const { ids, sent } = await setup(page, '?edit=k', { links: [0] }); const dlg = page.locator('#aboutDlg');
  await open(page, 1); await page.locator('.pop [data-barlink]').click();
  await expect(dlg.locator('.barmsg')).toHaveValue(new RegExp(`/${ID}/\\?bar=${T}`)); expect(sent.find(s => s.action === 'bar-link').place).toBe(ids[1]);
  await page.locator('#aboutClose').click();
  await open(page, 0); await page.locator('.pop [data-barlink]').click(); await expect(dlg).toContainText('вже є'); await expect(dlg.locator('.barmsg')).toHaveCount(0);
  await dlg.locator('#barNew').click(); await expect(dlg.locator('.barmsg')).toHaveValue(new RegExp(T));
});
