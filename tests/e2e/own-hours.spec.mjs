// Часы работы от владельца: кнопка «Додати години» в карточке (колонка hours), общие на все дни или по дням.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { parseHours } from '../../build/schedule.mjs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'dim-pyva';
test.skip(!clients.includes(ID), 'нужна собранная dim-pyva');

test('владелец вписывает часы магазину без карточки Google; гость кнопки не видит', async ({ page }) => {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const open = () => page.evaluate(() => { const { places, markers, map, cluster } = __beermap;
    document.dispatchEvent(new KeyboardEvent('keydown'));
    const i = Math.max(places.findIndex(p => !p.placeId), 0);
    map.setView(places[i].c, 16, { animate: false }); return new Promise(r => setTimeout(() => cluster.zoomToShowLayer(markers[i], () => { markers[i].openPopup(); r(i); }), 400)); });
  await open(); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop [data-hrs]')).toHaveCount(0);
  const api = await page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi);
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const sent = [];
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1], body = JSON.parse(route.request().postData() || '{}');
    if (action === 'hours') sent.push(body.hours);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(action === 'hours' ? { ok: true, h: parseHours(body.hours), built: true } : { ok: true, instant: true }), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(`/${ID}/?edit=k`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1500);
  const i = await open();
  await page.locator('.pop [data-hrs]').click();
  if (await page.locator('#edAll').isHidden()) await page.locator('#edSplit').click();
  const all = page.locator('#edAll input');
  await all.nth(0).fill('10:00'); await all.nth(1).fill('');
  await page.locator('#edHrsSave').click(); await expect(page.locator('#edDlg .err')).toContainText('і відкриття, і закриття');
  await all.nth(1).fill('22:00'); await page.locator('#edHrsSave').click();
  await expect(page.locator('#edDlg')).toBeHidden();
  expect(await page.evaluate(i => __beermap.places[i].h.length, i)).toBe(7);
  await open(); await expect(page.locator('.pop .hours')).toBeVisible();
  // по дням: неділя вихідний
  await page.locator('.pop [data-hrs]').click(); await page.locator('#edSplit').click();
  for (const k of [0, 1]) await page.locator('#edDays [data-d="0"] input').nth(k).fill('');
  const box = await page.locator('#edDlg').boundingBox(), vp = page.viewportSize();
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width); expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  await page.locator('#edHrsSave').click(); await expect(page.locator('#edDlg')).toBeHidden();
  expect(sent[0]).toBe('щодня 10:00–22:00');
  expect(parseHours(sent[1])).toHaveLength(6); expect(sent[1]).not.toContain('нд');
});
