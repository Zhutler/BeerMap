// «Отчёт с клиентами»: чужая таблица → точки карты. Google (Sheets, Places) подменён, база настоящая (node:sqlite).
import { test } from 'node:test';
import { sellsDrinks } from '../../build/gmaps-link.mjs';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { handle, hashKey, scheduled } from '../../worker/index.mjs';
import { parseReport, textToValues, sameSpot, cleanName, isLegal, isSure, assumeCity, resolveRow, checkReport, runAuto } from '../../worker/report.mjs';

const MAP_ID = 'm'.repeat(30), REP_ID = 'r'.repeat(30), URL_ = `https://docs.google.com/spreadsheets/d/${REP_ID}/edit#gid=77`;
const HEAD = ['name', 'type', 'city', 'street', 'house', 'place_id', 'lat', 'lng', 'active'];
const card = (id, name, street, house, city = 'Одеса') => ({ id, displayName: { text: name }, formattedAddress: `${street}, ${house}, ${city}`, location: { latitude: 46.4, longitude: 30.7 }, types: ['bar'],
  addressComponents: [{ longText: street, types: ['route'] }, { longText: house, types: ['street_number'] }, { longText: city, types: ['locality'] }, { shortText: 'UA', types: ['country'] }] });
const CARDS = [card('place_salty_1', 'Salty Horse', 'Канатна вулиця', '27'), card('place_kryla_2', 'Крила', 'вулиця Академіка Корольова', '79'), card('place_other_3', 'Зовсім інший бар', 'вулиця Грецька', '5')];

async function world(report) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), db = new DatabaseSync(':memory:');
  const STATS = { prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }) }) }) };
  const w = { report, map: [HEAD, ['Salty Horse', 'bar', 'Одеса', 'вулиця Канатна', '27', 'place_salty_1', '46', '30', 'так'], ['Чужа точка', 'bar', 'Одеса', 'вулиця Садова', '1', 'place_x_9', '46', '30', 'так']], builds: 0, searches: 0, real: globalThis.fetch };
  const cfg = { name: 'Мила', sheetCsvUrl: `https://docs.google.com/spreadsheets/d/${MAP_ID}/export?format=csv` };
  w.env = { STATS, ADMIN_KEY_HASH: await hashKey('boss'), DISPATCH_TOKEN: 't', GOOGLE_PLACES_API_KEY: 'g', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'bot@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) };
  globalThis.fetch = async (u, init = {}) => {
    u = decodeURIComponent(String(u)); const body = init.body && !(init.body instanceof URLSearchParams) ? JSON.parse(init.body) : null;
    if (u.includes('/client.json')) return u.includes('/myla/') ? Response.json(cfg) : new Response('', { status: 404 });
    if (u.includes('oauth2')) return Response.json({ access_token: 'x' });
    if (u.includes('/dispatches')) { w.builds++; return new Response(null, { status: 204 }); }
    if (u.includes('places:searchText')) { w.searches++; return Response.json({ places: CARDS.filter(c => body.textQuery.includes(c.addressComponents[1].longText) || body.textQuery.includes(c.displayName.text)) }); }
    if (u.includes('places.googleapis.com/v1/places/')) return Response.json(CARDS.find(c => u.includes(c.id)));
    if (u.includes(REP_ID)) {
      if (w.closed) return Response.json({ error: {} }, { status: 403 });
      return Response.json(u.includes('/values/') ? (assert.match(u, /'Клієнти'/, 'вкладка из gid ссылки'), { values: w.report }) : { sheets: [{ properties: { sheetId: 0, title: 'Суми' } }, { properties: { sheetId: 77, title: 'Клієнти' } }] });
    }
    if (u.includes(MAP_ID)) {
      if (u.includes(':batchUpdate')) { for (const d of body.data) { const [, c, r] = d.range.match(/!([A-Z])(\d+)/); w.map[r - 1][c.charCodeAt(0) - 65] = d.values[0][0]; } return Response.json({}); }
      if (u.includes(':append')) { w.map.push(...body.values); return Response.json({ updates: { updatedRange: `'T'!A${w.map.length}` } }); }
      return Response.json(u.includes('/values/') ? { values: w.map } : { sheets: [{ properties: { sheetId: 0, title: 'T' } }] });
    }
    throw new Error(u);
  };
  w.post = async (path, b = {}, key = 'boss') => (await handle(new Request(`https://w.test/api/admin/${path}`, { method: 'POST', body: JSON.stringify({ adminKey: key, client: 'myla', ...b }) }), w.env)).json();
  w.names = () => w.map.slice(1).filter(r => r[8] === 'так').map(r => r[0]); w.cfg = cfg;
  return w;
}
const REPORT = [['Звіт по клієнтах за грудень'], [], ['№', 'Контрагент', 'Торгова точка', 'Юридична адреса', 'Адреса доставки', 'Сума, грн', 'Телефон'],
  ['1', 'ФОП Кінь', 'Salty Horse', 'Київ, Хрещатик 1', 'м. Одеса, вул. Канатна, 27', '99999', '050'], ['2', 'ФОП Кінь', 'Salty Horse', '', 'м. Одеса, вул. Канатна, 27', '5', ''],
  ['3', 'ТОВ К', 'Крила', '', 'Одеса, вул. Академіка Корольова 79', '7', ''], ['4', 'ФОП Х', 'Хміль', '', 'Одеса, Грецька 5', '7', ''], ['5', 'ФОП Без адреси', 'Десь', '', '', '1', ''], ['', 'Разом', 'Разом', '', 'x', '1000', '']];

test('чужая таблица: шапка не в первой строке, адрес доставки важнее юридического, повторы и «Разом» не точки, суммы не читаем', () => {
  const r = parseReport(REPORT);
  assert.deepEqual(r.cols, { name: 2, address: 4, alt: 1 });
  assert.deepEqual(r.rows.map(x => x.name), ['Salty Horse', 'Крила', 'Хміль']); assert.equal(r.noAddress, 1);
  assert.ok(!JSON.stringify(r.rows).includes('99999'));
  assert.equal(parseReport([['Щось', 'Ще щось'], ['Бар', 'Одеса, Канатна 27']]).need, true, 'не узнали колонки – спрашиваем');
  assert.equal(parseReport([['Щось', 'Ще щось'], ['Бар', 'Одеса, Канатна 27']], { row: 0, cols: { name: 0, address: 1 } }).rows.length, 1);
  assert.deepEqual(parseReport([['Клиент', 'Город', 'Улица', 'Дом'], ['Бар', 'г. Одесса', 'Канатная', '27']]).rows.map(x => [x.city, x.addr]), [['Одесса', 'Канатная, 27']]);
  assert.equal(cleanName('ФОП Петренко І.І. «Паб Хміль»'), 'Паб Хміль'); assert.equal(cleanName('ТОВ Крила'), 'Крила'); assert.equal(cleanName('Товариш'), 'Товариш');
});
test('юрлицо из 1С: имя человека на карту не попадает, заведение ищем по адресу, выбирает человек', async () => {
  for (const x of ['ФОП Петренко І.І.', 'Петренко Іван Іванович', 'ТОВ Одеса-Трейд', 'ФОП Коваленко Олена Петрівна']) assert.equal(isLegal(x), true, x);
  for (const x of ['Salty Horse', 'ТОВ «Крила»', 'Наше Пиво', 'Паб Дядько Іван', 'Старий Млин', 'Товариш']) assert.equal(isLegal(x), false, x);
  const rows = parseReport([['Контрагент', 'Адреса доставки'], ['ФОП Петренко І.І.', 'Одеса, Канатна 27'], ['ФОП Петренко І.І. "Крила"', 'Одеса, Корольова 79']]).rows;
  assert.deepEqual(rows.map(x => [x.name, !!x.legal]), [['Петренко І.І.', true], ['Крила', false]]);
  const bar = { place_id: 'p', name: 'Salty Horse', city: 'Одеса', street: 'вулиця Канатна', house: '27', lat: 46, lng: 30 }, asked = [];
  const r = await resolveRow(rows[0], { resolve: async q => { asked.push(q); return { place: bar }; } });
  assert.deepEqual(r.candidates.map(x => x.name), ['Salty Horse']); assert.ok(!r.sure); assert.ok(asked.every(q => !q.includes('Петренко')), 'имя человека в Google не отправляем');
  const a = await resolveRow(rows[0], { resolve: async q => /^(бар|магазин)/.test(q) ? { error: 'x' } : { place: bar } });
  assert.equal(a.address.name, '', 'название впишет человек');
});
test('в доме нашёлся только компьютерный магазин: его не предлагаем, «просто адрес» есть всегда, точка карты по этому адресу первая', async () => {
  const w = await world([['Контрагент', 'Адреса доставки'], ['ФОП Вигаданий І.І.', 'Одеса, Канатна 27'], ['ФОП Інший Б.Б.', 'Одеса, Грецька 5'], ['Хміль', 'Одеса, Корольова 79']]);
  CARDS.unshift({ ...card('place_sun_9', 'SUN Компьютерные системы', 'Грецька вулиця', '5'), types: ['electronics_store', 'store'] });
  try {
    await w.post('report-save', { url: URL_ }); const c = await w.post('report-check'), [salty, other, hop] = (await w.post('report-find', { rows: c.fresh })).results;
    assert.deepEqual([salty.candidates[0].name, salty.candidates[0].existing], ['Salty Horse', 'active']); assert.ok(salty.address);
    assert.deepEqual(other.candidates.map(x => x.name), ['Зовсім інший бар']); assert.equal(other.address.name, ''); assert.equal(hop.address.name, 'Хміль'); assert.equal(hop.candidates[0].name, 'Крила');
    const a = await w.post('report-apply', { add: [{ key: salty.key, name: 'Вигаданий', ref: salty.candidates[0].ref }] });
    assert.deepEqual([a.added, w.builds, w.map.length], [[], 0, 3], 'только запомнили'); assert.equal((await w.post('report-check')).onMap, 1);
  } finally { CARDS.shift(); globalThis.fetch = w.real; }
});
test('торговая точка не заполнена: строка не теряется, имя берём из контрагента', () => {
  const r = parseReport([['Контрагент', 'Торгова точка', 'Адреса'], ['ФОП Петренко І.І.', '', 'Одеса, Канатна 27'], ['ТОВ Тест', 'Крила', 'Одеса, Корольова 79']]);
  assert.deepEqual(r.rows.map(x => [x.name, !!x.legal]), [['Петренко І.І.', true], ['Крила', false]]);
});
test('чужие карточки не предлагаем: другой адрес, или общее у названий только слово «магазин»', async () => {
  const P = (name, street, house, city = 'Одеса') => ({ place_id: name + house, name, city, street, house, lat: 46, lng: 30, drinks: true });
  const row = { key: 'k', name: 'Пивний магазин з дуже довгою назвою', city: '', addr: 'Одеса, вул. Академіка Корольова, 79' };
  const ask = async (row, list) => ((await resolveRow(row, { resolve: async () => ({ candidates: list }) })).candidates || []).map(x => x.name);
  const bohemian = P('Пивоварня Bohemian Kings Beer (фірмовий магазин)', 'проспект Князя Ярослава Мудрого', '7');
  assert.deepEqual(await ask(row, [bohemian]), []); assert.equal(isSure(row, { ...bohemian, street: 'вулиця Академіка Корольова', house: '79' }), false, 'дом тот же, название чужое');
  const w = { ...row, name: 'Крила' }, K = (street, house, city) => P('Крила', street, house, city);
  assert.deepEqual(await ask(w, [K('вулиця Канатна', '27')]), [], 'та же сеть, другой магазин');
  assert.deepEqual(await ask(w, [K('вулиця Академіка Корольова', '81')]), ['Крила'], 'сдвоенный дом');
  assert.deepEqual(await ask(w, [K('вулиця Нова', '79')]), ['Крила'], 'улицу переименовали'); assert.deepEqual(await ask(w, [K('вулиця Нова', '79', 'Київ')]), []);
  assert.deepEqual(await ask(w, [K('вулиця Нова', '81')]), []); assert.deepEqual(await ask(w, [P('Інший', 'вулиця Академіка Корольова', '79')]), ['Інший'], 'в том же доме – спросим');
});
test('город не написан: берём главный город карты, но чужой не подменяем', () => {
  const pts = [{ on: true, city: 'Одеса' }, { on: true, city: 'Одеса' }, { on: true, city: 'Київ' }], c = addr => assumeCity([{ city: '', addr }], pts)[0].city;
  for (const a of ['Корольова, 79', 'вул. Канатна, буд. 27, прим. 5', 'Канатна 27']) assert.equal(c(a), 'Одеса', a);
  for (const a of ['Киев, Межигорская 22', 'Южне, Приморська 5', 'м. Одеса, Канатна 27']) assert.equal(c(a), '', a);
});
test('бар записан по-своему: подсказываем, что стоит в этом доме, но сами не ставим', async () => {
  const P = (name, house, drinks = true) => ({ place_id: name, name, city: 'Одеса', street: 'вулиця Академіка Корольова', house, lat: 46, lng: 30, drinks }), row = { key: 'k', name: 'Точка Саші', city: 'Одеса', addr: 'Корольова, 79' };
  const r = await resolveRow(row, { resolve: async q => ({ candidates: /^(бар|магазин)/.test(q) ? [P('Beer House', '79'), P('Комп\'ютери', '79', false), P('Далекий', '7')] : [] }) });
  assert.deepEqual([r.candidates.map(x => x.name), !!r.sure, r.address.name], [['Beer House'], false, 'Точка Саші']);
  // Корольова, 79: первым поиском нашлась лаборатория в том же доме, и подсказку не искали
  const lab = await resolveRow(row, { resolve: async q => ({ candidates: /^магазин/.test(q) ? [P('Beer House', '79')] : [P('Сінево', '79', false)] }) });
  assert.deepEqual([lab.candidates?.map(x => x.name), lab.address.name], [['Beer House'], 'Точка Саші']);
  const asked = []; await resolveRow({ ...row, name: 'Beer House' }, { resolve: async q => { asked.push(q); return { candidates: [P('Beer House', '79')] }; } }); assert.equal(asked.length, 1, 'нашли по названию – лишний раз Google не спрашиваем');
});
test('кто наливает: рестораны, пабы, кафе и магазины – да, лаборатории и компьютеры – нет', () => {
  for (const [types, name] of [[['restaurant'], 'Х'], [['ukrainian_restaurant'], 'Х'], [['bar_and_grill'], 'Х'], [['gastropub'], 'Х'], [['coffee_shop'], 'Х'], [['supermarket'], 'Х'], [['store'], 'Beer House'], [['store'], 'Живе пиво'], [[], 'Паб «Крила»']]) assert.equal(sellsDrinks(types, name), true, `${types} ${name}`);
  for (const [types, name] of [[['medical_lab', 'health'], 'Сінево / Synevo'], [['electronics_store', 'store'], 'SUN Компьютерные системы'], [['store'], 'Барбершоп Борода'], [['beauty_salon'], 'Барвінок'], [[], '']]) assert.equal(sellsDrinks(types, name), false, `${types} ${name}`);
});
test('вставка текстом: из Excel (табуляции) и строками «Назва, місто, адреса»', () => {
  assert.equal(parseReport(textToValues('Клієнт\tАдреса\nКрила\tОдеса, Корольова 79')).rows[0].addr, 'Одеса, Корольова 79');
  assert.equal(parseReport(textToValues('\tКлієнт\tАдреса\n1\tФОП Петренко І.І. "Крила"\tОдеса, Корольова 79')).rows[0].name, 'Крила');
  assert.equal(parseReport(textToValues('Крила, Одеса, Корольова 79')).rows[0].name, 'Крила');
});
test('то же место: номер дома и улица целиком, «Академіка …» не путаем', () => {
  const row = { city: '', addr: 'м. Одеса, вул. Академіка Вільямса, 79' }, p = { city: 'Одеса', street: 'вулиця Академіка Корольова', house: '79' };
  assert.equal(sameSpot(row, p), false);
  assert.equal(sameSpot({ city: 'Одеса', addr: 'Корольова 79' }, p), true);
  assert.equal(sameSpot({ city: 'Одеса', addr: 'Корольова 7' }, p), false); assert.equal(sameSpot({ city: 'Одеса', addr: 'Корольова 79а' }, p), false);
  assert.equal(sameSpot({ city: '', addr: 'Корольова 79' }, p), false, 'город не назван – не уверены');
  assert.equal(sameSpot({ city: 'Киев', addr: 'ул. Саксаганского, 5' }, { city: 'Київ', street: 'вулиця Саксаганського', house: '5' }), true);
  assert.equal(sameSpot({ city: 'Одесса', addr: 'ул. Канатная, 27' }, { city: 'Одеса', street: 'вулиця Канатна', house: '27' }), true);
});
test('ссылка → проверка → добавить: своё узнали, уверенное нашли, сомнительное спросили; повторно ничего не дублируется', async () => {
  const w = await world(REPORT);
  try {
    assert.match((await w.post('report', {}, 'nope')).error, /ключ/); assert.equal((await w.post('report')).email, 'bot@x');
    assert.match((await w.post('report-save', { url: 'https://ya.ru' })).error, /Google-таблицу/);
    assert.equal((await w.post('report-save', { url: URL_ })).source.url, URL_);
    w.closed = true; assert.match((await w.post('report-check')).error, /bot@x.*Читатель/); w.closed = false;
    const c = await w.post('report-check');
    assert.deepEqual([c.total, c.onMap, c.noAddress, c.gone.length, c.guard], [3, 1, 1, 0, false]); assert.deepEqual(c.fresh.map(x => x.name), ['Крила', 'Хміль']); assert.equal(w.map.length, 3, 'проверка ничего не меняет');
    const f = (await w.post('report-find', { rows: c.fresh })).results;
    assert.equal(f[0].sure, true); assert.equal(f[0].place.name, 'Крила'); assert.ok(!f[1].sure && f[1].candidates.length, 'другое название по этому адресу – решает человек');
    const a = await w.post('report-apply', { link: c.link, add: [{ key: f[0].key, name: 'Крила', placeId: f[0].place.place_id }], skip: [{ key: f[1].key, name: 'Хміль' }] });
    assert.deepEqual(a.added, ['Крила']); assert.equal(w.builds, 1); assert.deepEqual(w.names(), ['Salty Horse', 'Чужа точка', 'Крила']);
    const again = await w.post('report-check'); assert.deepEqual([again.onMap, again.skipped, again.fresh.length, again.link.length], [2, 1, 0, 0]);
  } finally { globalThis.fetch = w.real; }
});
test('сам раз в день: новое добавил, пропавшее убрал только через неделю, точек не из отчёта не трогает, пустой отчёт ничего не сносит', async () => {
  const w = await world(REPORT.slice(0, 5)), build = async () => { w.builds++; return true; }, go = d => runAuto(w.env, 'myla', w.cfg, build, d);
  try {
    await w.post('report-save', { url: URL_, auto: true });
    await go('2027-01-11'); assert.equal(w.builds, 0, 'ничего нового – сборку не дёргаем');
    w.report = REPORT; assert.deepEqual((await go('2027-01-12')), { added: ['Крила'], removed: [], ask: 1, left: 0 });
    const n = w.searches; assert.equal((await go('2027-01-13')).ask, 1); assert.equal(w.searches, n, 'о сомнительном в Google каждый день не спрашиваем');
    w.report = REPORT.filter(r => r[2] !== 'Крила'); // не заказал на этой неделе
    await go('2027-01-14'); await go('2027-01-20'); assert.ok(w.names().includes('Крила'), 'неделю ждём');
    assert.deepEqual((await go('2027-01-21')).removed, ['Крила']); assert.deepEqual(w.names(), ['Salty Horse', 'Чужа точка']);
    w.report = []; assert.match((await go('2027-01-22')).error, /колонки|пустой/); w.report = REPORT.slice(0, 3); assert.match((await go('2027-01-30')).error, /пустой/); assert.deepEqual(w.names(), ['Salty Horse', 'Чужа точка']);
    w.report = REPORT; assert.equal((await checkReport(w.env, 'myla', w.cfg)).fresh.some(x => x.name === 'Крила'), true, 'вернулся в отчёт – снова предложим');
  } finally { globalThis.fetch = w.real; }
});
test('строка вернулась до срока: отсчёт недели начинается заново; адрес переписали – точка остаётся', async () => {
  const w = await world(REPORT.slice(0, 6)), go = d => runAuto(w.env, 'myla', w.cfg, async () => true, d);
  try {
    await w.post('report-save', { url: URL_, auto: true }); await go('2027-01-01');
    w.report = REPORT.slice(0, 5); await go('2027-01-02'); w.report = REPORT.slice(0, 6); await go('2027-01-05'); w.report = REPORT.slice(0, 5); await go('2027-01-06'); await go('2027-01-10');
    assert.ok(w.names().includes('Крила'));
    w.report = [...REPORT.slice(0, 5), ['3', '', 'Крила', '', 'м.Одеса, Корольова, буд. 79', '', '']]; await go('2027-01-25'); assert.ok(w.names().includes('Крила'));
  } finally { globalThis.fetch = w.real; }
});
test('cron: по одной карте, не чаще раза в день, замороженных пропускает, причину сбоя видно в админке', async () => {
  const w = await world(REPORT);
  try {
    assert.equal(await scheduled(w.env), null); await w.post('report-save', { url: URL_, auto: true });
    await w.post('set', { status: 'frozen' }); assert.equal(await scheduled(w.env), null); await w.post('set', { status: 'active' });
    w.closed = true; assert.match((await scheduled(w.env)).result.error, /Читатель/); assert.equal(await scheduled(w.env), null, 'сегодня уже пробовали');
    const { source } = await w.post('report'); assert.match(source.result.error, /Читатель/); assert.match(source.ran, /^\d{4}-/);
  } finally { globalThis.fetch = w.real; }
});
