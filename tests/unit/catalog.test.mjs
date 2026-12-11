// Каталог «Крафтові броварні України»: разбор таблицы, области, слой «Де випити», правила без конфликта интересов.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseCatalog, regionOf, barsFromClients, buildCatalog } from '../../build/catalog.mjs';

const regions = JSON.parse(readFileSync('data/regions/UKR-oblasts.geojson', 'utf8'));
const csv = readFileSync('tests/fixtures/catalog/breweries.csv', 'utf8');

test('таблица броварен: «ні» убирает (попросили убрать), без координат не ставим, вид по-украински', () => {
  const { breweries, errors } = parseCatalog(csv);
  const names = breweries.map(b => b.name);
  assert.ok(!names.includes('Прибрана Броварня'), 'active=ні: броварни в каталоге нет');
  assert.ok(!names.includes('Без координат'));
  assert.deepEqual(errors.map(e => e.name), ['Без координат']);
  assert.equal(breweries.find(b => b.name === 'Сидрерня Приклад').kind, 'cidery');
  assert.equal(breweries.find(b => b.name === 'Тестова Броварня').site, 'https://example.com');
});

test('области: Львов во Львовской, Франковск в Ивано-Франковской, Ялта в Крыму (маска с Крымом)', () => {
  const name = pt => regions.features.find(f => f.properties.id === regionOf(pt, regions))?.properties.name;
  assert.equal(name([49.8397, 24.0297]), 'Львівська область');
  assert.equal(name([48.9226, 24.7111]), 'Івано-Франківська область');
  assert.equal(name([44.4952, 34.1663]), 'Автономна Республіка Крим');
  assert.equal(regionOf([52.52, 13.405], regions), '', 'Берлин: не Украина');
});

test('«Де випити»: один бар с двух карт = одна точка, бренды со ссылками на свою карту', () => {
  const bars = barsFromClients([
    { id: 'a', name: 'Бренд А', places: [{ id: 'p1', name: 'Паб', type: 'bar', city: 'Львів', street: 'вулиця X', house: '1', c: [49.8, 24], placeId: 'ChIJsame' }] },
    { id: 'b', name: 'Бренд Б', places: [{ id: 'q7', name: 'Паб «Х»', type: 'bar', city: 'Львів', street: 'вул. X', house: '1', c: [49.8, 24], placeId: 'ChIJsame' },
      { id: 'q8', name: 'Інший', type: 'shop', city: 'Київ', street: 'вулиця Y', house: '2', c: [50.4, 30.5] }] },
  ]);
  assert.equal(bars.length, 2);
  const pub = bars.find(b => b.placeId === 'ChIJsame');
  assert.deepEqual(pub.brands, [{ name: 'Бренд А', client: 'a', place: 'p1' }, { name: 'Бренд Б', client: 'b', place: 'q7' }]);
});

test('сборка: «Де купити» только у броварни с собранной картой; порядок по алфавиту; noindex до запуска; точки только с согласия', () => {
  const dist = mkdtempSync(join(tmpdir(), 'cat-'));
  const mapHtml = places => `<script id="map-data" type="application/json">${JSON.stringify({ places })}</script>`;
  mkdirSync(join(dist, 'honir')); writeFileSync(join(dist, 'honir', 'index.html'), mapHtml([{ id: 'x', name: 'Бар', type: 'bar', city: 'Львів', street: 'вулиця Z', house: '3', c: [49.84, 24.03] }]));
  const { breweries } = parseCatalog(csv);
  const { data, html } = buildCatalog({ breweries, regions, clients: [], outDir: join(dist, 'out'), dist });
  assert.equal(data.breweries.find(b => b.name === 'Гонір').map, '/honir/');
  assert.equal(data.breweries.find(b => b.name === 'Loca Deserta Meadery').map, '', 'карта клиента не собрана: «скоро», а не битая ссылка');
  assert.deepEqual(data.breweries.map(b => b.name), [...data.breweries.map(b => b.name)].sort((a, z) => a.localeCompare(z, 'uk')), 'по алфавиту, не по оплате');
  assert.equal(data.bars.length, 0, 'без согласия клиента (catalog: true) его точек в каталоге нет');
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  const ui = (readFileSync('catalog/app.js', 'utf8') + readFileSync('catalog/index.html', 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); // без комментариев: только то, что видит гость
  assert.ok(!/рейтинг|топ-|рекоменду|найкращ/i.test(ui), 'без рейтингов');
  const withBars = buildCatalog({ breweries, regions, clients: [{ id: 'honir', name: 'Гонір' }], outDir: join(dist, 'out2'), dist });
  assert.equal(withBars.data.bars[0].brands[0].client, 'honir');
});

test('карта клиента не уводит гостей в каталог к конкурентам', () => {
  const tpl = readFileSync('template/index.html', 'utf8') + readFileSync('template/app.js', 'utf8');
  assert.ok(!/brovarni/.test(tpl), 'в шаблоне клиентской карты нет ссылок на каталог');
});
