// Ссылка для бара: владелец создаёт, бармен видит и меняет только свою точку.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'blukach', T = 'a1b2c3d4e5f6a1b2c3d4e5f6';
test.skip(!clients.includes(ID), 'нужна собранная blukach');
const DRINKS = ['Вирій', 'Довга історія'].map((title, i) => ({ id: `d${i}`, title, style: '', abv: '', volume: '', text: '', photo: '' }));

async function setup(page, query, { bar = 200, links = [], onLoad = () => {} } = {}) {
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
  onLoad(); await page.goto(`/${ID}/${query}`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1500);
  return { ids, sent };
}
const open = (page, i) => page.evaluate(i => { const { places, markers, map, cluster } = __beermap; map.closePopup(); map.setView(places[i].c, 16, { animate: false });
  return new Promise(r => setTimeout(() => cluster.zoomToShowLayer(markers[i], () => { markers[i].openPopup(); r(); }), 400)); }, i);

test('бармен: страница только с кранами, без карты; сохраняет, обновление страницы оставляет его там же', async ({ page }) => {
  const errors = [], tiles = []; page.on('pageerror', e => errors.push(e.message));
  const { ids, sent } = await setup(page, `?bar=${T}`, { onLoad: () => page.on('request', r => /openfreemap|tile\.openstreetmap/.test(r.url()) && r.frame().url().includes('bar=') && tiles.push(r.url())) }); const dlg = page.locator('#aboutDlg');
  const name = await page.evaluate(() => __beermap.places[3].name);
  await expect(dlg.locator('#aboutTitle')).toHaveText(name);
  await expect(page.locator('#map')).toBeHidden(); await expect(page.locator('#fab')).toBeHidden(); await expect(page.locator('#aboutClose')).toBeHidden(); expect(tiles).toEqual([]);
  const box = await dlg.boundingBox(), vp = page.viewportSize(); expect(box.height).toBeGreaterThanOrEqual(vp.height - 1); expect(box.width).toBeGreaterThanOrEqual(Math.min(640, vp.width) - 1);
  await page.keyboard.press('Escape'); await expect(dlg).toBeVisible();
  await dlg.locator('[data-pick="d1"]').click(); await dlg.locator('#tapSave').click();
  await expect(dlg).toContainText('Збережено'); expect(sent.find(s => s.action === 'bar' && s.drinks)).toMatchObject({ bar: T, drinks: ['d1'] });
  await dlg.locator('#barAgain').click(); await expect(dlg.locator('[data-pick="d1"]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload(); await expect(dlg.locator('[data-pick="d1"]')).toBeVisible();
  // обычная карта в этом же телефоне: ключ в адрес не попадает, в своей карточке есть кнопка, в чужой нет
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1200); await expect(dlg).toBeHidden(); expect(page.url()).not.toContain(T);
  await open(page, 3); await expect(page.locator('.pop [data-mybar]')).toBeVisible(); await expect(page.locator('.pop .rm')).toHaveCount(0); await expect(page.locator('#addBtn')).toBeHidden();
  await open(page, 0); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop [data-mybar]')).toHaveCount(0);
  expect(ids.length).toBeGreaterThan(3); expect(errors).toEqual([]);
});
test('выключенная ссылка: понятно сказали и дали выйти на карту', async ({ page }) => {
  await setup(page, `?bar=${T}`, { bar: 403 }); const dlg = page.locator('#aboutDlg');
  await expect(dlg).toContainText('не діє');
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('beermap-bar')))).toEqual([]);
  await dlg.locator('a').click(); await page.waitForFunction(() => window.__beermap); await expect(page.locator('#map')).toBeVisible(); await expect(dlg).toBeHidden();
});
test('владелец: создаёт ссылку; если уже есть – предупреждаем', async ({ page }) => {
  const { ids, sent } = await setup(page, '?edit=k', { links: [0] }); const dlg = page.locator('#aboutDlg');
  await open(page, 1); await page.locator('.pop [data-barlink]').click();
  await expect(dlg.locator('.barmsg')).toHaveValue(new RegExp(`/${ID}/\\?bar=${T}`)); expect(sent.find(s => s.action === 'bar-link').place).toBe(ids[1]);
  await page.locator('#aboutClose').click();
  await open(page, 0); await page.locator('.pop [data-barlink]').click(); await expect(dlg).toContainText('вже є'); await expect(dlg.locator('.barmsg')).toHaveCount(0);
  await dlg.locator('#barNew').click(); await expect(dlg.locator('.barmsg')).toHaveValue(new RegExp(T));
});
test('владелец: список всех баров с «Надіслати», включается опцией', async ({ page, isMobile }) => {
  await page.addInitScript(() => { window.__out = []; let first = true; navigator.share = async d => { if (first) { first = false; throw new DOMException('', 'NotAllowedError'); } window.__out.push(d.text); }; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { if (first) { first = false; throw new DOMException('', 'NotAllowedError'); } window.__out.push(t); } } }); });
  await setup(page, '?edit=k'); await expect(page.locator('#barsBtn')).toBeHidden(); // по умолчанию выключено
  await page.route(`**/${ID}/?edit=k`, async r => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace('"barList":false', '"barList":true') }); });
  const { ids, sent } = await setup(page, '?edit=k', { links: [0] }); const dlg = page.locator('#aboutDlg');
  if (isMobile) await page.evaluate(() => { document.getElementById('panel').dataset.open = 'true'; });
  await page.locator('#barsBtn').click(); await expect(dlg.locator('.bar')).toHaveCount(ids.length);
  // первый раз телефон просит ещё один тап: ссылка уже готова, вторую не создаём
  const b = dlg.locator('[data-send="1"]'); await b.click(); await expect(dlg).toContainText('торкніться ще раз'); await b.click(); await expect(b).toHaveText('Ще раз');
  expect(await page.evaluate(() => window.__out)).toEqual([expect.stringContaining(`/${ID}/?bar=${T}`)]); expect(sent.filter(s => s.action === 'bar-link')).toHaveLength(1);
  // у кого ссылка уже есть: сперва предупреждаем
  const a = dlg.locator('[data-send="0"]'); await a.click(); await expect(dlg).toContainText('перестане працювати'); expect(sent.filter(s => s.action === 'bar-link')).toHaveLength(1);
  await a.click(); await expect.poll(() => sent.filter(s => s.action === 'bar-link').length).toBe(2); expect(sent.at(-1).place).toBe(ids[0]);
});
