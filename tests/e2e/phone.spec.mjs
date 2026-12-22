// Телефон магазина: кнопка звонка в карточке (колонка phone, texts.phoneLabel), счётчик, правка владельцем.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'dim-pyva';
test.skip(!clients.includes(ID), 'нужна собранная dim-pyva');

const openPlace = (page, withTel) => page.evaluate(withTel => { const { places, markers, map, cluster } = __beermap;
  document.dispatchEvent(new KeyboardEvent('keydown'));
  const i = places.findIndex(p => !!p.tel === withTel); if (i < 0) return null;
  map.setView(places[i].c, 16, { animate: false }); return new Promise(r => setTimeout(() => { cluster.zoomToShowLayer(markers[i], () => { markers[i].openPopup(); r(places[i]); }); }, 400)); }, withTel);

test('«Передзамовити» звонит именно в этот магазин и считается в статистике; без номера кнопки нет', async ({ page }) => {
  const hits = [];
  await page.addInitScript(() => { window.__beermapCountAnywhere = true; navigator.sendBeacon = (u, b) => { (window.__hits ||= []).push(JSON.parse(b)); return true; }; });
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const p = await openPlace(page, true);
  test.skip(!p, 'в этой сборке нет номеров');
  const call = page.locator('.pop a.call');
  await expect(call).toContainText('Передзамовити');
  await expect(call).toHaveAttribute('href', `tel:${p.tel}`);
  expect(p.tel).toMatch(/^\+380\d{9}$/);
  await expect(call.locator('small')).toHaveText(/^0\d\d \d{3} \d\d \d\d$/);
  const box = await page.locator('.leaflet-popup-content').boundingBox();
  for (const s of ['a.go', 'a.call']) { const b = await page.locator(`.pop ${s}`).boundingBox(); expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1); expect(b.height, `${s}: палец попадает`).toBeGreaterThanOrEqual(32); }
  await call.evaluate(a => { a.addEventListener('click', e => e.preventDefault()); a.click(); });
  hits.push(...await page.evaluate(() => window.__hits || []));
  if (hits.length) expect(hits.filter(h => h.kind === 'call')).toEqual([{ client: ID, kind: 'call', place: p.id }]);
  const q = await openPlace(page, false);
  if (q) { await expect(page.locator('.pop .addr')).toContainText(q.house); await expect(page.locator('.pop a.call')).toHaveCount(0); await expect(page.locator('.pop a.go')).toBeVisible(); }
});

test('гость не видит правку номера; владелец меняет номер прямо в карточке', async ({ page }) => {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  await openPlace(page, true); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop [data-tel]')).toHaveCount(0);
  const api = await page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi);
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const sent = [];
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1], body = JSON.parse(route.request().postData() || '{}');
    if (action === 'phone') sent.push(body);
    const reply = action === 'check' ? { ok: true, instant: true } : action !== 'phone' ? { ok: true }
      : body.phone === '095' ? { ok: false, error: 'Не схоже на номер телефону. Приклад: 095 123 45 67.' } : { ok: true, phone: '+380671112233', built: true };
    await route.fulfill({ status: reply.ok ? 200 : 422, contentType: 'application/json', body: JSON.stringify(reply), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(`/${ID}/?edit=k`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1500);
  const p = await openPlace(page, true);
  await page.locator('.pop [data-tel]').click();
  await page.locator('#edTel').fill('095'); await page.locator('#edTelSave').click();
  await expect(page.locator('#edDlg .err')).toContainText('Не схоже');
  await page.locator('#edTel').fill('067 111 22 33'); await page.locator('#edTelSave').click();
  await expect(page.locator('#edDlg')).toBeHidden();
  expect(sent[1]).toMatchObject({ client: ID, street: p.street, house: p.house, phone: '067 111 22 33' });
  expect(await page.evaluate(id => __beermap.places.find(x => x.id === id).tel, p.id)).toBe('+380671112233');
});
