// «Що тут ллють» (about.taps): гость видит свежие отметки в карточке и ищет, где есть напиток; владелец отмечает тапом.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'blukach';
test.skip(!clients.includes(ID), 'нужна собранная blukach');
const DRINKS = ['Вирій', 'Довга історія', 'Читанка'].map((title, i) => ({ id: `d${i}`, title, style: 'IPA', abv: '5%', volume: '0,33 л', text: '', photo: '' }));
const ago = n => new Date(Date.now() - n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

async function setup(page, url = `/${ID}/`) {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const { api, ids } = await page.evaluate(() => ({ api: JSON.parse(document.getElementById('map-data').textContent).cfg.editApi, ids: __beermap.places.map(p => p.id) }));
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const sent = []; let taps = [{ place: ids[0], drink: 'd0', at: ago(3) }, { place: ids[0], drink: 'd1', at: ago(5) }, { place: ids[1], drink: 'd0', at: ago(1) }, { place: ids[2], drink: 'd0', at: ago(40) }];
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1].split('?')[0], body = JSON.parse(route.request().postData() || '{}');
    if (action === 'taps') { sent.push(body); taps = body.confirm ? taps.map(t => body.confirm.includes(t.place) ? { ...t, at: ago(0) } : t) : body.place ? [...taps.filter(t => t.place !== body.place), ...body.drinks.map(d => ({ place: body.place, drink: d, at: ago(0) }))] : [...taps.filter(t => t.drink !== body.drink), ...body.places.map(p => ({ place: p, drink: body.drink, at: ago(0) }))]; }
    await route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(action === 'drinks' ? { ok: true, drinks: DRINKS, taps } : { ok: true, instant: true, taps }) });
  });
  const loaded = page.waitForResponse(r => r.url().includes('/api/drinks'));
  await page.goto(url); await page.waitForFunction(() => window.__beermap); await loaded; await page.waitForTimeout(1200);
  return { ids, sent };
}
const open = (page, i) => page.evaluate(i => { const { places, markers, map, cluster } = __beermap; document.dispatchEvent(new KeyboardEvent('keydown')); map.closePopup();
  map.setView(places[i].c, 16, { animate: false }); return new Promise(r => setTimeout(() => cluster.zoomToShowLayer(markers[i], () => { markers[i].openPopup(); r(); }), 400)); }, i);

test('гость: кнопка только при свежих отметках, список с датой, «Де знайти» оставляет нужные места', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await setup(page);
  await open(page, 2); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop .taps')).toHaveCount(0); // отметке 40 дней
  await open(page, 0); await expect(page.locator('.pop .taps')).toContainText('2'); await expect(page.locator('.pop [data-tapsedit]')).toHaveCount(0);
  await page.locator('.pop .taps').click();
  const dlg = page.locator('#aboutDlg'); await expect(dlg.locator('.drink h4')).toHaveText(['Вирій', 'Довга історія']); await expect(dlg).toContainText('3 дні тому');
  await page.locator('#aboutClose').click();
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click();
  await expect(dlg.locator('.find')).toHaveCount(2); // «Читанки» нигде нет: кнопки нет
  await dlg.locator('[data-find="d0"]').click();
  await expect(dlg).toBeHidden(); await expect(page.locator('#only')).toContainText('Вирій');
  await expect.poll(() => page.locator('#list .place').count()).toBe(2);
  await page.locator('#only').click(); await expect(page.locator('#only')).toBeHidden();
  expect(await page.locator('#list .place').count()).toBeGreaterThan(5); expect(errors).toEqual([]);
});

test('владелец: отмечает пиво в точке и точки для пива', async ({ page, isMobile }) => {
  const { ids, sent } = await setup(page, `/${ID}/?edit=k`);
  // отметке 40 дней: карта сама спрашивает, «Ні» ведёт к выбору пива
  const dlg = page.locator('#aboutDlg'); await expect(dlg).toContainText('Ще актуально?'); await expect(dlg.locator('.ask')).toHaveCount(1);
  await page.locator('#aboutClose').click();
  await open(page, 0); await page.locator('.pop [data-tapsedit]').click();
  await expect(page.locator('.pick[aria-pressed="true"]')).toHaveCount(2);
  await page.locator('[data-pick="d2"]').click(); await page.locator('[data-pick="d0"]').click(); await page.locator('#tapSave').click();
  await expect(page.locator('#aboutDlg')).toBeHidden();
  expect(sent[0].place).toBe(ids[0]); expect(sent[0].drinks.sort()).toEqual(['d1', 'd2']);
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click(); await page.locator('[data-where="d2"]').click();
  await expect(page.locator('.pick[aria-pressed="true"]')).toHaveCount(1);
  await page.locator(`[data-pick="${ids[3]}"]`).click(); await page.locator('#tapSave').click();
  await expect(page.locator('#aboutDlg')).toBeHidden(); expect(sent[1].places.sort()).toEqual([ids[0], ids[3]].sort());
});

test('владелец: «Ще актуально?» Так / Ні и «Усе актуально» в карточке', async ({ page }) => {
  const { ids, sent } = await setup(page, `/${ID}/?edit=k`);
  const dlg = page.locator('#aboutDlg'); await expect(dlg.locator('.ask')).toHaveCount(1);
  await dlg.locator('[data-no]').click(); await expect(dlg.locator('.pick[aria-pressed="true"]')).toHaveCount(1); // «Ні»: поправить список
  await page.locator('#aboutClose').click();
  await page.reload(); await page.waitForFunction(() => window.__beermap);
  await dlg.locator('[data-yes]').click(); await expect(dlg).toBeHidden();
  expect(sent).toEqual([expect.objectContaining({ confirm: [ids[2]] })]);
  await page.waitForTimeout(800); await open(page, 0);
  await page.locator('.pop [data-tapsok]').click(); await expect.poll(() => sent.length).toBe(2); expect(sent[1].confirm).toEqual([ids[0]]);
  await open(page, 0); await expect(page.locator('.pop .okd')).toBeVisible(); await expect(page.locator('.pop [data-tapsok]')).toHaveCount(0);
});
