// Владелец по своей ссылке: «Ваші напої випили в нових місцях» → «Ні» убирает, «Так» ведёт в обычное добавление точки. Гость ничего не видит.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS ? process.env.CLIENTS.split(',') : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'blukach';
test.skip(!clients.includes(ID), 'нужна собранная blukach');
const X = (n, name) => ({ venue: `/v/x/${n}`, name, address: 'вул. Вірменська, 33, Львів', c: [49.8433, 24.0332], at: new Date(Date.now() - 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }), beers: ['Барлівайн', 'Надвечірʼя'], n: 2 });

async function setup(page, url) {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const api = await page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi);
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const sent = [];
  await page.route(`${api}/api/**`, async route => {
    const a = route.request().url().split('/api/')[1].split('?')[0], body = JSON.parse(route.request().postData() || '{}'); sent.push([a, body.venue || body.placeId]);
    const place = { name: 'Човен', address: 'вулиця Вірменська, 33, Львів', lat: 49.8433, lng: 24.0332, type: 'bar', place_id: 'ChIJchoven0001' };
    const r = { drinks: { drinks: [], taps: [], sips: [] }, found: { found: [X(1, 'ProRock Pub'), X(2, 'Човен')] }, 'found-find': { place }, add: { row: 9, built: true } }[a] || { instant: true };
    await route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, ...r }) });
  });
  await page.goto(url); await page.waitForFunction(() => window.__beermap);
  return sent;
}
test('владелец: «Ні» убирает место, «Так» находит карточку и добавляет', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const sent = await setup(page, `/${ID}/?edit=k`), dlg = page.locator('#aboutDlg');
  await expect(dlg.locator('.ask')).toHaveCount(2); await expect(dlg).toContainText('ProRock Pub'); await expect(dlg).toContainText('вчора');
  if (process.env.SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SHOTS}/f1-${test.info().project.name}.png` }); }
  await dlg.locator('[data-no]').first().click(); await expect(dlg.locator('.ask')).toHaveCount(1);
  await dlg.locator('[data-yes]').click();
  const ed = page.locator('#edDlg'); await expect(ed).toContainText('Вірменська, 33'); await expect(dlg).toBeHidden();
  if (process.env.SHOTS) { await page.waitForTimeout(1200); await page.screenshot({ path: `${process.env.SHOTS}/f2-${test.info().project.name}.png` }); }
  await ed.locator('#edAdd').click(); await expect(ed).toContainText('Готово'); await ed.locator('[data-close]').click();
  await expect(dlg).toBeHidden();
  expect(sent.filter(s => /found-done|^add$/.test(s[0]))).toEqual([['found-done', '/v/x/1'], ['add', 'ChIJchoven0001'], ['found-done', '/v/x/2']]);
  expect(errors).toEqual([]);
});
test('владелец передумал: закрыл добавление – вопрос снова на месте', async ({ page }) => {
  await setup(page, `/${ID}/?edit=k`);
  await page.locator('#aboutDlg [data-yes]').first().click(); await expect(page.locator('#edDlg')).toContainText('Вірменська');
  await page.keyboard.press('Escape'); await expect(page.locator('#aboutDlg .ask')).toHaveCount(2);
});
test('гость вопроса не видит и ничего не запрашивает', async ({ page }) => {
  const sent = await setup(page, `/${ID}/`); await page.waitForTimeout(800);
  await expect(page.locator('#aboutDlg')).toBeHidden(); expect(sent.filter(s => /found/.test(s[0]))).toEqual([]);
});
