// Поиск «как пишут люди» (рус/укр, «вул.», номер дома, тип) и ссылка на конкретную точку (?place=).
// Примеры из живого отзыва по карте «Нізащо Мила» (тестовая таблица tests/fixtures/nizashcho-myla.csv).
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'nizashcho-myla';
test.skip(!clients.includes(ID), 'нужна собранная nizashcho-myla');

async function open(page, query = '') {
  await page.goto(`/${ID}/${query}`);
  await page.waitForFunction(() => window.__beermap);
}
async function search(page, isMobile, q) {
  if (isMobile) await page.evaluate(() => { document.getElementById('panel').dataset.open = 'true'; });
  await page.locator('#q').fill(q);
  await page.waitForTimeout(400);
  return found(page);
}
/** Под нагрузкой список обновляется позже: expect.poll(() => found(page)) дождётся нового */
const found = page => page.locator('#list .place').evaluateAll(els => els.map(e => e.querySelector('b').textContent + ' | ' + e.querySelector('small').textContent));

test('поиск понимает русский, «вул./ул.» и номер дома', async ({ page, isMobile }) => {
  await open(page);
  const cases = [
    ['Головківська', /Головківська/],
    ['головковская', /Головківська/],
    ['вул. Головківська', /Головківська/],
    ['ул. Головковская 25', /Головківська, 25/],
    ['будупиво', /BuduPivo/],
    ['Болгарська 87а', /Болгарська, 87а/],
    ['болгарская 87-А', /Болгарська, 87а/],
  ];
  const all = await page.evaluate(() => __beermap.places.length);
  for (const [q, re] of cases) {
    await search(page, isMobile, q);
    await expect.poll(async () => { const list = await found(page); return list.length < all && list.some(x => re.test(x)); }, `«${q}»`).toBe(true);
  }
});
test('поиск не показывает лишнего: название, номер дома, тип', async ({ page, isMobile }) => { // отдельно: на сервере без видеокарты каждый поиск идёт секунды
  await open(page);
  await search(page, isMobile, 'будупиво'); await expect.poll(() => found(page), 'все три BuduPivo').toHaveLength(3);
  await search(page, isMobile, 'Болгарська 87а'); await expect.poll(() => found(page), 'номер дома сужает').toHaveLength(1);
  const bars = await page.evaluate(() => __beermap.places.filter(p => p.type === 'bar').length);
  await search(page, isMobile, 'бар'); await expect.poll(() => found(page), 'тип закладу').toHaveLength(bars);
});

test('поделиться точкой: кнопка в карточке → ссылка ?place= открывает эту точку', async ({ page, context, isMobile }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.waitForTimeout(2000);
  const target = await page.evaluate(() => { const p = __beermap.places.find(p => p.street.includes('Болгарська')); return { id: p.id, name: p.name }; });
  expect(target.id).toMatch(/^[a-z0-9-]+$/);
  await search(page, isMobile, 'Болгарська 87а');
  await page.locator('#list .place').first().click();
  const share = page.locator('.leaflet-popup .share');
  await expect(share).toBeVisible({ timeout: 5000 });
  await page.evaluate(() => { delete navigator.share; }); // без системного меню: копирование
  await share.click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(`/${ID}/?place=${target.id}`);

  // по ссылке: попап этой точки открыт, карта приближена
  await page.goto(`/${ID}/?place=${target.id}`);
  await page.waitForFunction(() => window.__beermap);
  await expect(page.locator('.leaflet-popup h3')).toHaveText(target.name, { timeout: 6000 });
  await expect(page.locator('.leaflet-popup .addr')).toContainText('87а');
  expect(await page.evaluate(() => __beermap.map.getZoom())).toBeGreaterThanOrEqual(15);
});

test('«Поділитися» видно, что сработало; без доступа к буферу ссылка показывается в карточке', async ({ page, context, isMobile }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.waitForTimeout(2000);
  await page.evaluate(() => { delete navigator.share; }); // как на компьютере и во встроенных браузерах
  await search(page, isMobile, 'Болгарська 87а');
  await page.locator('#list .place').first().click();
  const share = page.locator('.leaflet-popup .share');
  await expect(share).toBeVisible({ timeout: 5000 });
  await share.click();
  await expect(share).toHaveText(/Скопійовано/); // заметно прямо на кнопке, а не мелкой строкой внизу панели

  // встроенный браузер Telegram/Instagram: буфер запрещён, prompt() не показывается
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); window.prompt = () => null; });
  // та же открытая карточка (на телефоне список уже закрыт шторкой, повторный клик по нему уходил мимо)
  await page.locator('.leaflet-popup .share').click();
  const field = page.locator('.leaflet-popup input.share-url');
  await expect(field).toBeVisible();
  await expect(field).toHaveValue(/\/nizashcho-myla\/\?place=budupivo-bolharska-87a$/);
});

test('превью ссылки: полный адрес картинки и страницы', async ({ page }) => {
  await open(page);
  const og = await page.evaluate(() => ({ img: document.querySelector('meta[property="og:image"]').content, url: document.querySelector('meta[property="og:url"]')?.content }));
  expect(og.img).toBe(`https://dekupyty.com/${ID}/og.jpg`); // превью 1200×630, а не растянутое лого 220px
  expect((await page.request.get(`/${ID}/og.jpg`)).status(), 'og.jpg опубликован рядом с картой').toBe(200);
  expect(og.url).toBe(`https://dekupyty.com/${ID}/`);
});

test('ближайшая точка далеко: честно «у вашому місті поки немає»', async ({ page, context, isMobile }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 49.5883, longitude: 34.5514 }); // Полтава
  await open(page);
  await page.waitForTimeout(2000);
  await page.locator(isMobile ? '#fab' : '#near').click();
  await page.waitForTimeout(2500);
  await expect(page.locator(isMobile ? '#toast' : '#status')).toContainText(/У вашому місті поки немає\. Найближче: .+, \d+ км/);
});
