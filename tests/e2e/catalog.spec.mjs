// Каталог «Крафтові броварні України» (dist/brovarni, собранный из tests/fixtures/catalog/breweries.csv).
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
test.skip(!existsSync('dist/brovarni/index.html'), 'каталог не собран (node build/catalog.mjs)');

test('броварни на карте; у клиента «Де купити» ведёт на его карту, у остальных «скоро» и ссылка на лендинг', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/brovarni/'); await page.waitForFunction(() => window.__catalog);
  const n = await page.evaluate(() => __catalog.breweries.length);
  await page.evaluate(() => __catalog.openRegion('UA-46'));
  // все броварни на карте (отдельной меткой или в группе с числом; группы рисуются только в кадре)
  expect(await page.evaluate(() => __catalog.brewLayer.getLayers().length)).toBe(n);
  await page.waitForTimeout(800); // анимация групп
  await expect(page.locator('.bm, .bmc').first()).toBeVisible();
  await page.evaluate(() => __catalog.brewMarkers[__catalog.breweries.find(b => b.map).id].fire('click'));
  await expect(page.locator('#card .buy')).toHaveAttribute('href', /^\/[a-z0-9-]+\/$/);
  await page.evaluate(() => __catalog.brewMarkers[__catalog.breweries.find(b => !b.map).id].fire('click'));
  await expect(page.locator('#card .soon')).toContainText('Де купити – скоро');
  await expect(page.locator('#card .soon a')).toHaveAttribute('href', '/');
  await expect(page.locator('#card .gone')).toContainText('приберемо');
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('«Де випити»: «Серед іншого тут наливають», бренд ведёт на свою карту сразу на этот бар', async ({ page }) => {
  await page.goto('/brovarni/'); await page.waitForFunction(() => window.__catalog);
  test.skip(!(await page.evaluate(() => __catalog.bars.length)), 'в каталоге нет точек с карт клиентов');
  await page.click('#mBars');
  const bar = await page.evaluate(() => __catalog.bars[0]);
  await page.evaluate(b => { __catalog.map.setView(b.c, 17, { animate: false }); }, bar);
  await page.waitForTimeout(800);
  await page.locator(`.leaflet-marker-icon[title="${bar.name}"]`).first().click();
  await expect(page.locator('#card .pour')).toContainText('Серед іншого тут наливають');
  await expect(page.locator('#card .pour a').first()).toHaveAttribute('href', `/${bar.brands[0].client}/?place=${bar.brands[0].place}`);
});

test('ссылка на карточку броварни ?b= открывает её', async ({ page }) => {
  await page.goto('/brovarni/'); await page.waitForFunction(() => window.__catalog);
  const b = await page.evaluate(() => __catalog.breweries[0]);
  await page.goto(`/brovarni/?b=${b.id}`); await page.waitForFunction(() => window.__catalog);
  await expect(page.locator('#card h2')).toHaveText(b.name);
});

test('стартовый экран: области-кнопки с числом броварень, тап – карта области, «Уся Україна» – назад', async ({ page }) => {
  await page.goto('/brovarni/'); await page.waitForFunction(() => window.__catalog);
  await expect(page.locator('#start')).toBeVisible();
  await expect(page.locator('#start .reg.has')).not.toHaveCount(0);
  expect(await page.locator('#start').evaluate(el => /\p{Lu}<\/div>/u.test(el.innerHTML))).toBe(false); // без кружков с буквами
  await page.locator('.reg[data-id="UA-46"] > path').click();
  await expect(page.locator('#start')).toBeHidden();
  const z = await page.evaluate(() => __catalog.map.getZoom());
  expect(z).toBeGreaterThanOrEqual(7);
  await expect(page).toHaveURL(/\?r=UA-46/);
  await page.click('#back');
  await expect(page.locator('#start')).toBeVisible();
});

test('броварни в одном городе не налезают друг на друга: группа с числом, тап – приближение, обе видны', async ({ page }) => {
  await page.goto('/brovarni/?r=UA-46'); await page.waitForFunction(() => window.__catalog);
  await page.waitForTimeout(600);
  // на уровне области метки не перекрываются: любые две видимые метки дальше 20 px
  const close = await page.evaluate(() => { const r = [...document.querySelectorAll('.bm, .bmc')].map(e => e.getBoundingClientRect()).map(b => [b.x + b.width / 2, b.y + b.height / 2]);
    let k = 0; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]) < 20) k++; return k; });
  expect(close).toBe(0);
  const grp = page.locator('.bmc').first();
  await expect(grp).toBeVisible();
  const z0 = await page.evaluate(() => __catalog.map.getZoom());
  await grp.click();
  await expect.poll(() => page.evaluate(() => __catalog.map.getZoom())).toBeGreaterThan(z0);
});
