// «Відкрито зараз»: часы из карточек Google (тестовые часы tests/fixtures/hours.json), время подменено.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'nizashcho-myla';
test.skip(!clients.includes(ID), 'нужна собранная nizashcho-myla');
// Только на тестовых часах (tests/fixtures/hours.json): в живой сборке у точек настоящие часы из Google
test.skip(!process.env.FIXTURE_HOURS, 'живая сборка: часы настоящие, проверяем только на тестовых (FIXTURE_HOURS=1)');

// Пятница 4 декабря 2026, Киев = UTC+2. Время задаём через window.__beermapNow: page.clock замораживает и анимации Leaflet
async function at(page, isoUtc) {
  await page.addInitScript(t => { window.__beermapNow = t; }, Date.parse(isoUtc));
  await page.goto(`/${ID}/`);
  await page.waitForFunction(() => window.__beermap);
  test.skip(!(await page.evaluate(() => __beermap.places.some(p => p.h))), 'сборка без часов (нужен --hours tests/fixtures/hours.json)');
}
const popupOf = async (page, name) => {
  // как сама карта: markercluster сам приближает и показывает маркер, потом открываем карточку
  await page.evaluate(n => new Promise(res => { const { places, markers, cluster, map } = __beermap; map.closePopup();
    const m = markers[places.findIndex(p => p.name === n)]; cluster.zoomToShowLayer(m, () => { m.openPopup(); res(); }); }), name);
  // карточка именно этой точки (предыдущая ещё гаснет)
  return page.locator('.leaflet-popup').filter({ has: page.locator('h3', { hasText: name }) }).locator('.hours');
};

test('утро: закрыто, откроется сегодня; круглосуточно; тимчасово зачинено', async ({ page }) => {
  await at(page, '2026-12-04T09:00:00Z'); // 11:00 по Киеву
  await page.waitForTimeout(2000);
  await expect(await popupOf(page, 'Shanson Bar')).toHaveText('Зачинено · відкриється сьогодні о 12:00');
  await expect(await popupOf(page, 'Пиво Плюс')).toHaveText('Відкрито цілодобово');
  await expect(await popupOf(page, 'ViBeer')).toHaveText('Тимчасово зачинено');
});

test('вечер и после полуночи: «відкрито до», через полночь', async ({ page }) => {
  await at(page, '2026-12-04T18:30:00Z'); // 20:30
  await page.waitForTimeout(2000);
  await expect(await popupOf(page, 'Shanson Bar')).toHaveText('Відкрито до 23:00');
  await at(page, '2026-12-04T23:30:00Z'); // субота 01:30
  await page.waitForTimeout(2000);
  await expect(await popupOf(page, 'Ржавий Краб')).toHaveText('Відкрито до 02:00');
  await expect(await popupOf(page, 'Shanson Bar')).toHaveText('Зачинено · відкриється сьогодні о 12:00');
});

test('фильтр «Відкрито зараз» оставляет только открытые', async ({ page, isMobile }) => {
  await at(page, '2026-12-04T09:00:00Z'); // 11:00: открыт только круглосуточный
  if (isMobile) await page.evaluate(() => { document.getElementById('panel').dataset.open = 'true'; });
  await page.locator('#openNow').click();
  await expect(page.locator('#openNow')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#list .place b')).toHaveText(['Пиво Плюс']);
  expect(await page.evaluate(() => __beermap.cluster.getLayers().length)).toBe(1);
  await expect(page.locator('#list .place small.hours')).toHaveText('цілодобово');
  await page.locator('#openNow').click();
  expect(await page.evaluate(() => __beermap.cluster.getLayers().length)).toBeGreaterThan(5);
});
