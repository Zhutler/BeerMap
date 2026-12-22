// Отдаление: плитки следующего масштаба готовы заранее, иначе вокруг старого кадра пустота
// (скрин владельца, Блукач, грудень 2026). Сервер плиток подменяем: тест не зависит от интернета.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
test.skip(!clients.length, 'нет собранных карт');

test('пока карта стоит, плитки для отдаления уже скачаны', async ({ page }) => {
  const seen = new Map(), errors = [], cors = { 'Access-Control-Allow-Origin': '*' };
  await page.route('https://tiles.openfreemap.org/**', route => {
    const u = route.request().url(), m = u.match(/\/t\/(\d+)\/(\d+)\/(\d+)\.pbf/);
    if (m) { const k = m.slice(1).join('/'); seen.set(k, (seen.get(k) || 0) + 1); return route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: '', headers: cors }); }
    if (u.includes('/styles/')) return route.fulfill({ contentType: 'application/json', headers: cors, body: JSON.stringify({ version: 8,
      sources: { openmaptiles: { type: 'vector', tiles: ['https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 } },
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eee' } }, { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water' }] }) });
    return route.fulfill({ status: 404, headers: cors, body: '' });
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/${clients[0]}/`); await page.waitForFunction(() => window.__beermap);
  const c = await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown')); const { map, places } = __beermap; map.setView(places[0].c, 11, { animate: false }); return places[0].c; });
  // Leaflet 10 = плитки 9: та, в которой стоит центр карты
  const tile = z => { const n = 2 ** z, r = c[0] * Math.PI / 180; return [z, Math.floor((c[1] + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n)].join('/'); };
  await expect.poll(() => seen.has(tile(10)), { timeout: 15000 }).toBe(true);
  await expect.poll(() => seen.has(tile(9)), { timeout: 8000 }).toBe(true);
  // и лежат готовыми в памяти карты: при отдалении второй раз не запрашиваются
  await page.waitForTimeout(500); const before = seen.get(tile(9));
  await page.evaluate(() => new Promise(r => { __beermap.map.once('zoomend', r); __beermap.map.zoomOut(1); }));
  await page.waitForTimeout(800);
  expect(seen.get(tile(9))).toBe(before); expect(errors).toEqual([]);
});
