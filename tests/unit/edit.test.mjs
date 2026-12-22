// «Додати точку»: ссылка Google Maps → карточка → строка таблицы; воркер с ключом владельца.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { parseMapsUrl, resolveLink, placeToRow, guessType, parseBulk, resolveLine } from '../../build/gmaps-link.mjs';
import { handle, hashKey } from '../../worker/index.mjs';
import { resolveCities } from '../../build/geocode/chain.mjs';

const HOPPY = {
  id: 'ChIJhoppyhog000001', displayName: { text: 'Hoppy Hog' }, formattedAddress: 'Дерибасівська вул., 5, Одеса, Одеська область, Україна, 65000',
  location: { latitude: 46.4843211, longitude: 30.7384567 }, types: ['bar', 'point_of_interest'], googleMapsUri: 'https://maps.google.com/?cid=1',
  websiteUri: 'https://www.instagram.com/hoppyhog.odesa/',
  addressComponents: [
    { longText: '5', types: ['street_number'] }, { longText: 'Дерибасівська вулиця', types: ['route'] },
    { longText: 'Одеса', types: ['locality', 'political'] }, { longText: 'Україна', shortText: 'UA', types: ['country'] }],
};
const OTHER_HOG = { ...HOPPY, id: 'ChIJotherhog000002', location: { latitude: 46.47, longitude: 30.73 } };
const SHANSON = {
  id: 'ChIJshanson0000003', displayName: { text: 'Shanson Bar' }, formattedAddress: 'Фонтанська дорога, 153, Одеса',
  location: { latitude: 46.401516, longitude: 30.75486 }, types: ['bar'],
  addressComponents: [{ longText: '153', types: ['street_number'] }, { longText: 'Фонтанська дорога', types: ['route'] }, { longText: 'Одеса', types: ['locality'] }, { shortText: 'UA', types: ['country'] }],
};
const FULL = 'https://www.google.com/maps/place/Hoppy+Hog/@46.4843,30.7384,17z/data=!3m1!4b1!4m6!3m5!1s0x40c631:0x1!8m2!3d46.4843211!4d30.7384567!16s';

/** Подмена fetch: Google-редиректы, Places, Sheets, GitHub. */
function mockNet({ sheetRows = [], places = {} } = {}) {
  const log = [];
  const sheet = { header: ['name', 'type', 'city', 'street', 'house', 'old_street', 'instagram', 'gmaps_url', 'place_id', 'lat', 'lng', 'note', 'active'], rows: sheetRows };
  const res = (body, status = 200, headers = {}) => new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  const fetchImpl = async (url, opts = {}) => {
    url = String(url); log.push({ url, method: opts.method || 'GET', body: opts.body });
    if (url === 'https://maps.app.goo.gl/hoppy') return res('', 302, { location: FULL });
    // как в жизни: share.google → google.com/share.google?q=<код> → поиск
    if (url === 'https://share.google/shanson') return res('', 302, { location: 'https://www.google.com/share.google?q=shanson' });
    if (url === 'https://www.google.com/share.google?q=shanson') return res('', 302, { location: 'https://www.google.com/search?q=Shanson+Bar&kgmid=/g/11' });
    if (url.includes('raw.githubusercontent.com')) return url.includes('/loca-deserta/') ? res({ name: 'Loca Deserta', sheetCsvUrl: 'https://docs.google.com/spreadsheets/d/1jLWLh9hizyTO1xpQiyxV-J6WmY_bJn9fTRbx97szLe8/export?format=csv', countries: ['UKR'], editKeyHash: await hashKey('secret-key') }) : res('404', 404);
    if (url.includes('places:searchText')) {
      const q = JSON.parse(opts.body).textQuery;
      return res({ places: places[q] || [] });
    }
    if (url.includes('places.googleapis.com/v1/places/')) return res([HOPPY, SHANSON].find(p => url.includes(p.id)) || {}, 200);
    if (url.includes('oauth2')) return res({ access_token: 't' });
    if (url.includes('fields=sheets')) return res({ sheets: [{ properties: { title: 'Точки' } }] });
    if (url.includes(':append')) { sheet.rows.push(...JSON.parse(opts.body).values); return res({ updates: { updatedRange: `'Точки'!A${sheet.rows.length + 1}:M${sheet.rows.length + 1}` } }); }
    if (url.includes('values:batchUpdate')) return res({});
    if (url.includes('/values/')) return res({ values: [sheet.header, ...sheet.rows] });
    if (url.includes('api.github.com')) return res('', 204);
    throw new Error('unexpected ' + url);
  };
  return { log, sheet, fetchImpl };
}

test('ссылки Google Maps разбираются: название, точка карточки, place_id, поиск', () => {
  assert.deepEqual(parseMapsUrl(FULL), { name: 'Hoppy Hog', near: [46.4843211, 30.7384567] });
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/?q=place_id:ChIJabc123'), { placeId: 'ChIJabc123' });
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/search/?api=1&query=Punkraft&query_place_id=ChIJxyz'), { placeId: 'ChIJxyz', name: 'Punkraft' });
  assert.deepEqual(parseMapsUrl('https://www.google.com/search?q=Shanson+Bar&kgmid=/g/11'), { name: 'Shanson Bar' });
  assert.equal(parseMapsUrl('не ссылка'), null);
});

test('карточка → строка таблицы: улица с типом впереди, дом, город, instagram, тип', () => {
  const r = placeToRow(HOPPY);
  assert.equal(r.street, 'вулиця Дерибасівська');
  assert.equal(r.house, '5');
  assert.equal(r.city, 'Одеса');
  assert.equal(r.instagram, 'hoppyhog.odesa');
  assert.equal(r.type, 'bar');
  assert.equal(r.lat, 46.484321);
  assert.equal(guessType(['liquor_store', 'store']), 'shop');
  assert.equal(placeToRow({ ...SHANSON, addressComponents: [] }).house, 'б/н');
  // как у NeResto в жизни: Google отдал номер дома словом «будинок»
  const withHouse = n => placeToRow({ ...SHANSON, addressComponents: [{ longText: n, types: ['street_number'] }, { longText: 'провулок Івана Луценка', types: ['route'] }, { longText: 'Одеса', types: ['locality'] }] }).house;
  assert.equal(withHouse('будинок 3-7'), '3-7');
  assert.equal(withHouse('буд. 5А'), '5А');
  assert.equal(withHouse('д. 12'), '12');
  assert.equal(withHouse('14/2'), '14/2');
});

test('короткая ссылка: раскрываем и берём карточку в точке из ссылки, а не одноимённую рядом', async () => {
  const { fetchImpl } = mockNet({ places: { 'Hoppy Hog': [OTHER_HOG, HOPPY] } });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try {
    const r = await resolveLink('https://maps.app.goo.gl/hoppy', { apiKey: 'k', fetchImpl });
    assert.equal(r.place.place_id, 'ChIJhoppyhog000001');
  } finally { globalThis.fetch = real; }
});

test('share.google без города (как в живой проверке: q=Шансон): ищем в городах клиента', async () => {
  const SH = { ...SHANSON, displayName: { text: 'Шансон' } };
  const { fetchImpl, log } = mockNet({ places: { 'Шансон, Одеса': [SH] } });
  const real = globalThis.fetch; globalThis.fetch = async (u, o) => String(u).startsWith('https://share.google/live')
    ? new Response(null, { status: 302, headers: { location: 'https://www.google.com/search?sca_esv=x&kgmid=/g/11c1g5k2jl&q=%D0%A8%D0%B0%D0%BD%D1%81%D0%BE%D0%BD&shndl=30' } })
    : fetchImpl(u, o);
  try {
    const r = await resolveLink('https://share.google/live', { apiKey: 'k', fetchImpl: globalThis.fetch, cities: ['Одеса', 'Луцьк'] });
    assert.equal(r.place?.place_id, SHANSON.id, JSON.stringify(r));
    const queries = log.filter(l => l.url.includes('searchText')).map(l => JSON.parse(l.body).textQuery);
    assert.deepEqual(queries, ['Шансон', 'Шансон, Одеса']);
  } finally { globalThis.fetch = real; }
});

test('share.google (как в чате про Шансон бар) и не-Google ссылка', async () => {
  const { fetchImpl } = mockNet({ places: { 'Shanson Bar': [SHANSON] } });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try {
    const r = await resolveLink('https://share.google/shanson', { apiKey: 'k', fetchImpl });
    assert.equal(r.place.name, 'Shanson Bar');
    assert.equal(r.place.street, 'Фонтанська дорога');
    assert.match((await resolveLink('https://instagram.com/x', { apiKey: 'k', fetchImpl })).error, /не посилання Google Maps/);
  } finally { globalThis.fetch = real; }
});

async function withWorker(net, fn) {
  const real = globalThis.fetch; globalThis.fetch = net.fetchImpl;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = { GOOGLE_PLACES_API_KEY: 'k', DISPATCH_TOKEN: 'gh', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'bot@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) };
  const call = async (action, body) => (await handle(new Request(`https://w.test/api/${action}`, { method: 'POST', body: JSON.stringify({ client: 'loca-deserta', key: 'secret-key', ...body }) }), env));
  try { await fn(call); } finally { globalThis.fetch = real; }
}

test('воркер: чужой ключ не пускает', async () => {
  await withWorker(mockNet(), async call => {
    const r = await call('check', { key: 'wrong' });
    assert.equal(r.status, 403);
    assert.equal((await call('check', { client: 'nope' })).status, 404);
    assert.equal((await call('check')).status, 200);
  });
});

test('воркер: добавляет строку в таблицу по колонкам и сразу запускает сборку', async () => {
  const net = mockNet({ places: { 'Hoppy Hog': [HOPPY] } });
  await withWorker(net, async call => {
    const res = await (await call('resolve', { url: 'https://maps.app.goo.gl/hoppy' })).json();
    assert.equal(res.place.name, 'Hoppy Hog');
    assert.equal(res.place.existing, undefined);
    const add = await call('add', { placeId: res.place.place_id, type: 'shop' });
    const j = await add.json();
    assert.equal(add.status, 200, j.error);
    assert.equal(j.built, true);
    assert.deepEqual(net.sheet.rows[0], ['Hoppy Hog', 'shop', 'Одеса', 'вулиця Дерибасівська', '5', '', 'hoppyhog.odesa', 'https://maps.google.com/?cid=1', 'ChIJhoppyhog000001', 46.484321, 30.738457, '', 'так']);
    const dispatch = net.log.find(l => l.url.includes('/actions/workflows/build-deploy.yml/dispatches'));
    assert.deepEqual(JSON.parse(dispatch.body), { ref: 'main', inputs: { client: 'loca-deserta' } }); // быстрая сборка одного клиента
    // второй раз: уже есть на карте
    assert.equal((await call('add', { placeId: 'ChIJhoppyhog000001', type: 'bar' })).status, 409);
    assert.equal((await (await call('resolve', { url: 'https://maps.app.goo.gl/hoppy' })).json()).place.existing, 'active');
  });
});

test('воркер: «Прибрати» ставит active = ні, повторное добавление возвращает', async () => {
  const row = ['VASCO craft beer', 'shop', 'Харків', 'вулиця Сумська', '25', '', '', '', 'ChIJhoppyhog000001', '', '', '', ''];
  const net = mockNet({ sheetRows: [row] });
  await withWorker(net, async call => {
    const r = await call('remove', { name: 'VASCO craft beer', street: 'вулиця Сумська', house: '25' });
    assert.equal(r.status, 200);
    const upd = net.log.find(l => l.url.includes('values:batchUpdate'));
    assert.deepEqual(JSON.parse(upd.body).data, [{ range: "'Точки'!M2", values: [['ні']] }]);
    row[12] = 'ні';
    assert.equal((await call('remove', { name: 'VASCO craft beer', street: 'вулиця Сумська', house: '25' })).status, 404);
    const back = await (await call('add', { placeId: 'ChIJhoppyhog000001', type: 'shop' })).json();
    assert.equal(back.reactivated, true);
  });
});

test('воркер: телефон магазина: колонка phone дописывается, если её нет; опечатка не сохраняется; пусто убирает номер', async () => {
  const row = ['VASCO craft beer', 'shop', 'Харків', 'вулиця Сумська', '25', '', '', '', 'ChIJhoppyhog000001', '', '', '', 'так'];
  const at = { name: 'VASCO craft beer', street: 'вулиця Сумська', house: '25' };
  const net = mockNet({ sheetRows: [row] });
  await withWorker(net, async call => {
    const r = await call('phone', { ...at, phone: '095-780-63-55' });
    assert.equal(r.status, 200); assert.equal((await r.json()).phone, '+380957806355');
    assert.deepEqual(JSON.parse(net.log.find(l => l.url.includes('values:batchUpdate')).body).data,
      [{ range: "'Точки'!N1", values: [['phone']] }, { range: "'Точки'!N2", values: [['+380957806355']] }]);
    assert.ok(net.log.some(l => l.url.includes('/dispatches')), 'сборка запущена');
    assert.equal((await call('phone', { ...at, phone: '095-780' })).status, 422);
    assert.equal((await (await call('phone', { ...at, phone: '' })).json()).phone, '');
    assert.equal((await call('phone', { ...at, house: '99', phone: '0957806355' })).status, 404);
    assert.equal((await call('phone', { ...at, key: 'wrong', phone: '0957806355' })).status, 403);
  });
});

test('воркер: часы от владельца пишутся в колонку hours; непонятные не сохраняются; чужой ключ не пускает', async () => {
  const row = ['VASCO craft beer', 'shop', 'Харків', 'вулиця Сумська', '25', '', '', '', '', '', '', '', 'так'];
  const at = { name: 'VASCO craft beer', street: 'вулиця Сумська', house: '25' };
  const net = mockNet({ sheetRows: [row] });
  await withWorker(net, async call => {
    const r = await call('hours', { ...at, hours: 'щодня 10:00–22:00' });
    assert.equal(r.status, 200); assert.equal((await r.json()).h.length, 7);
    assert.deepEqual(JSON.parse(net.log.find(l => l.url.includes('values:batchUpdate')).body).data,
      [{ range: "'Точки'!N1", values: [['hours']] }, { range: "'Точки'!N2", values: [['щодня 10:00–22:00']] }]);
    assert.ok(net.log.some(l => l.url.includes('/dispatches')), 'сборка запущена');
    assert.equal((await call('hours', { ...at, hours: 'вранці' })).status, 422);
    assert.deepEqual((await (await call('hours', { ...at, hours: '' })).json()).h, []);
    assert.equal((await call('hours', { ...at, key: 'wrong', hours: '10-22' })).status, 403);
  });
});

test('город, которого нет в справочнике: рамка по координатам точек (добавлены ссылкой)', async () => {
  const cities = {};
  const fails = await resolveCities([{ city: 'Обухів', lat: 50.11, lng: 30.62 }], { cities, country: 'UKR', providers: [], offline: true });
  assert.deepEqual(fails, []);
  assert.deepEqual(cities['Обухів'].bbox, [50.06, 30.57, 50.16, 30.67]);
  // без координат по-прежнему ошибка
  assert.equal((await resolveCities([{ city: 'Ірпінь', lat: null }], { cities, country: 'UKR', providers: [], offline: true })).length, 1);
});

test('список: вставка из Excel (табуляции), заголовок, пустые и повторы', () => {
  const text = 'Назва\tМісто\tАдреса\nHoppy Hog\tОдеса\tДерибасівська 5\n\n  hoppy hog\tодеса\tдерибасівська 5 \nhttps://maps.app.goo.gl/hoppy\nShanson Bar, Одеса, Фонтанська дорога 153';
  assert.deepEqual(parseBulk(text), ['Hoppy Hog, Одеса, Дерибасівська 5', 'https://maps.app.goo.gl/hoppy', 'Shanson Bar, Одеса, Фонтанська дорога 153']);
  assert.equal(parseBulk(Array.from({ length: 300 }, (_, i) => `Точка ${i}`).join('\n')).length, 200);
  assert.deepEqual(parseBulk('Магазин Пиво, Одеса, Дерибасівська 5'), ['Магазин Пиво, Одеса, Дерибасівська 5']); // название, а не заголовок
});

test('список: строка «Назва, місто, адреса» без ссылки', async () => {
  const { fetchImpl } = mockNet({ places: { 'Shanson Bar, Одеса, Фонтанська дорога 153': [SHANSON], 'Нема Такого, Одеса': [], 'Кабан, Одеса': [HOPPY] } });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try {
    assert.equal((await resolveLine('Shanson Bar, Одеса, Фонтанська дорога 153', { apiKey: 'k' })).place.place_id, SHANSON.id);
    assert.match((await resolveLine('Нема Такого, Одеса', { apiKey: 'k' })).error, /нічого не знайшов/);
    // Google нашёл другое название: не добавляем молча, а даём подтвердить
    assert.equal((await resolveLine('Кабан, Одеса', { apiKey: 'k' })).candidates.length, 1);
    assert.equal((await resolveLine('https://maps.app.goo.gl/hoppy', { apiKey: 'k' })).place?.place_id ?? null, null); // без places-ответа на «Hoppy Hog»
  } finally { globalThis.fetch = real; }
});

test('воркер: список ищется пачкой, добавляется одной записью в таблицу и одной сборкой; дубли пропускаются', async () => {
  const row = ['Shanson Bar', 'bar', 'Одеса', 'Фонтанська дорога', '153', '', '', '', SHANSON.id, '', '', '', 'так'];
  const net = mockNet({ sheetRows: [row], places: { 'Hoppy Hog, Одеса': [HOPPY], 'Shanson Bar, Одеса': [SHANSON] } });
  await withWorker(net, async call => {
    const r = await (await call('bulk-resolve', { lines: ['Hoppy Hog, Одеса', 'Shanson Bar, Одеса', 'Нема, Одеса'] })).json();
    assert.equal(r.results[0].place.place_id, HOPPY.id);
    assert.equal(r.results[1].place.existing, 'active');
    assert.ok(r.results[2].error);
    const add = await (await call('bulk-add', { items: [{ placeId: HOPPY.id, type: 'bar' }, { placeId: SHANSON.id, type: 'bar' }, { placeId: HOPPY.id, type: 'bar' }] })).json();
    assert.deepEqual(add.added, ['Hoppy Hog']);
    assert.deepEqual(add.skipped, ['Shanson Bar']);
    assert.equal(net.sheet.rows.length, 2); // одна новая строка, без повтора
    assert.equal(net.log.filter(l => l.url.includes(':append')).length, 1);
    assert.equal(net.log.filter(l => l.url.includes('/dispatches')).length, 1);
    // промежуточная пачка без сборки
    await call('bulk-add', { items: [], build: false });
    assert.equal(net.log.filter(l => l.url.includes('/dispatches')).length, 1);
  });
});
