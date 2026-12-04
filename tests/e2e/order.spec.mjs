// Доставка: если у клиента есть магазин/приложение (client.json → order.url), карта ведёт туда.
// Конфиг подменяем на лету: у тестовых клиентов order не задан, их карты не меняются.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'loca-deserta';
test.skip(!clients.includes(ID), 'нужна собранная loca-deserta');
const SHOP = 'https://shop.example/app';

async function withOrder(page) {
  await page.route(`**/${ID}/`, async route => {
    const res = await route.fetch();
    const html = (await res.text()).replace('"order":null', `"order":{"url":"${SHOP}","label":"Замовити з доставкою"}`);
    await route.fulfill({ response: res, body: html });
  });
}

test('без order кнопки доставки нет (остальные карты не меняются)', async ({ page }) => {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  await expect(page.locator('#order')).toBeHidden();
});

test('кнопка «Замовити з доставкою» в панели ведёт в магазин', async ({ page, isMobile }) => {
  await withOrder(page);
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  if (isMobile) await page.evaluate(() => { document.getElementById('panel').dataset.open = 'true'; });
  const a = page.locator('#order');
  await expect(a).toBeVisible();
  await expect(a).toHaveText('Замовити з доставкою');
  await expect(a).toHaveAttribute('href', SHOP);
  await expect(a).toHaveAttribute('target', '_blank');
});

test('«Що поруч» далеко от точек: в подсказке сразу «Замовити з доставкою»', async ({ page, context, isMobile }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 49.5883, longitude: 34.5514 }); // Полтава: ближайшая точка далеко
  await withOrder(page);
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(2000);
  await page.locator(isMobile ? '#fab' : '#near').click();
  const box = page.locator(isMobile ? '#toast' : '#status');
  await expect(box).toContainText('У вашому місті поки немає');
  const act = box.locator('a.act');
  await expect(act).toHaveText('Замовити з доставкою');
  await expect(act).toHaveAttribute('href', SHOP);
  if (isMobile) await expect(act).toBeVisible(); // подсказка нажимается (обычно она «прозрачна» для пальца)
});
