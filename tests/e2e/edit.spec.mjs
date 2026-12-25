// «Додати точку» на карте: владелец по личной ссылке ?edit=ключ. Воркер подменён (page.route).
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'loca-deserta';
test.skip(!clients.includes(ID), 'нужна собранная loca-deserta');

let STATS_PLACE = 'x';
const PLACE = { name: 'Хмільний Двір', type: 'bar', city: 'Одеса', street: 'вулиця Грецька', house: '10', address: 'Грецька вул., 10, Одеса', lat: 46.4826, lng: 30.7396, place_id: 'ChIJnewplace00001' };

async function openEdit(page, { key = 'k', check = { ok: true, instant: true } } = {}) {
  const calls = [];
  const api = await (async () => { await page.goto(`/${ID}/`); return page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi); })();
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1];
    const body = JSON.parse(route.request().postData() || '{}');
    // карта с витриной (about.taps) сразу спрашивает напитки: это не действие владельца
    if (action.startsWith('drinks')) return route.fulfill({ contentType: 'application/json', body: '{"ok":true,"drinks":[],"taps":[]}', headers: { 'Access-Control-Allow-Origin': '*' } });
    if (action === 'found') return route.fulfill({ contentType: 'application/json', body: '{"ok":true,"found":[]}', headers: { 'Access-Control-Allow-Origin': '*' } }); // новые места с Untappd: found.spec
    calls.push({ action, body });
    const reply = {
      check: () => check,
      resolve: () => body.url.includes('bad') ? { ok: false, error: 'Це не посилання Google Maps.' } : { ok: true, place: PLACE },
      add: () => ({ ok: true, row: 30, name: body.address?.name || PLACE.name, built: true }),
      address: () => /Нема/.test(body.line) ? { ok: false, error: 'Не знайшли таку адресу. Перевірте місто, вулицю і номер будинку.' }
        : { ok: true, place: { name: body.name, type: 'shop', city: 'Одеса', street: 'вулиця Канатна', house: '22', address: 'вулиця Канатна, 22, Одеса', lat: 46.4790, lng: 30.7420 } },
      remove: () => ({ ok: true, row: 3, built: true }),
      'bulk-resolve': () => ({ ok: true, results: body.lines.map((line, i) => line.startsWith('Нема') ? { line, error: 'Google нічого не знайшов.' }
        : line.startsWith('Двоє') ? { line, candidates: [{ ...PLACE, name: 'Двоє А', place_id: 'ChIJcandA000001' }, { ...PLACE, name: 'Двоє Б', place_id: 'ChIJcandB000001' }] }
        : line.startsWith('Старий') ? { line, place: { ...PLACE, name: 'Старий', place_id: 'ChIJold00000001', existing: 'active' } }
        : { line, place: { ...PLACE, name: line.split(',')[0], place_id: `ChIJbulk${String(i).padStart(7, '0')}${line.length}` } }) }),
      'bulk-add': () => ({ ok: true, added: body.items.map(x => x.placeId), skipped: [], built: true }),
      stats: () => ({ ok: true, days: 30, totals: { open: 812, route: 57, share: 9, near: 140 }, byDay: [{ day: '2026-12-01', n: 30 }, { day: '2026-12-02', n: 45 }],
        topRoutes: [{ place: STATS_PLACE, n: 21 }] }),
    }[action]();
    await route.fulfill({ status: reply.ok ? 200 : 422, contentType: 'application/json', body: JSON.stringify(reply), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(`/${ID}/${key ? `?edit=${key}` : ''}`);
  await page.waitForFunction(() => window.__beermap);
  await page.waitForTimeout(2000);
  return calls;
}
const addButton = (page, isMobile) => page.locator(isMobile ? '#fabAdd' : '#addBtn');

test('посетитель кнопку не видит', async ({ page, isMobile }) => {
  await openEdit(page, { key: '' });
  await expect(addButton(page, isMobile)).toBeHidden();
});

test('чужой или старый ключ: кнопки нет, понятное сообщение', async ({ page, isMobile }) => {
  await openEdit(page, { key: 'old', check: { ok: false, error: 'Посилання для редагування застаріло. Попросіть нове.' } });
  await expect(addButton(page, isMobile)).toBeHidden();
  await expect(page.locator(isMobile ? '#toast' : '#status')).toContainText('застаріло');
});

test('не продлил абонплату: кнопок нет, объясняем почему и куда писать, ключ не стираем', async ({ page, isMobile }) => {
  const message = 'Ви не можете вносити зміни на карту, оскільки послугу не продовжено. Карта для відвідувачів працює як і раніше.';
  await openEdit(page, { check: { ok: true, frozen: true, message, contact: 'https://t.me/Zhuuk' } });
  await expect(addButton(page, isMobile)).toBeHidden();
  await expect(page.locator(isMobile ? '#fabStats' : '#statsBtn')).toBeHidden();
  const note = page.locator(isMobile ? '#toast' : '#status');
  await expect(note).toContainText('послугу не продовжено');
  await expect(note.locator('a.act')).toHaveAttribute('href', 'https://t.me/Zhuuk');
  expect(await page.evaluate(id => localStorage.getItem(`beermap-edit:${id}`), ID), 'продлит, и та же ссылка снова заработает').toBe('k');
  expect(await page.evaluate(() => __beermap.places.length)).toBeGreaterThan(0); // карта для гостей на месте
});

test('владелец: вставил ссылку → превью на карте → выбрал тип → добавил', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const calls = await openEdit(page);
  await addButton(page, isMobile).click();
  const dlg = page.locator('#edDlg');
  await expect(dlg).toBeVisible();

  await dlg.locator('#edUrl').fill('https://bad.example/x');
  await dlg.locator('#edFind').click();
  await expect(dlg.locator('.err')).toContainText('не посилання');

  await dlg.locator('#edUrl').fill('https://maps.app.goo.gl/abc');
  await dlg.locator('#edFind').click();
  await expect(dlg.locator('.card b')).toHaveText(PLACE.name);
  await expect(page.locator('.pending')).toHaveCount(1); // точка видна на карте ещё до добавления
  await dlg.locator('[data-t="shop"]').click();
  await page.screenshot({ path: `test-results/screenshots/edit-preview-${isMobile ? 'mobile' : 'desktop'}.png` });
  await dlg.locator('#edAdd').click();
  await expect(dlg).toContainText('Готово');
  await expect(dlg).toContainText('2–3 хвилини');
  expect(calls.find(c => c.action === 'add').body).toMatchObject({ client: ID, key: 'k', placeId: PLACE.place_id, type: 'shop' });

  await dlg.locator('[data-close]').click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('.pending')).toHaveCount(1); // остаётся до обновления карты
  expect(errors).toEqual([]);
});

test('владелец: магазина нет в Google → «Додати за адресою» → превью → добавил без карточки', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const calls = await openEdit(page);
  await addButton(page, isMobile).click();
  const dlg = page.locator('#edDlg');
  await dlg.locator('#edAddr').click();
  await expect(dlg.locator('#edName')).toHaveValue(/.+/); // назва за замовчуванням – назва бренду
  await dlg.locator('#edName').fill('Наш магазин');
  await dlg.locator('#edLine').fill('Нема такої, 1');
  await dlg.locator('#edFindAddr').click();
  await expect(dlg.locator('.err')).toContainText('Не знайшли');
  await dlg.locator('#edLine').fill('Одеса, Канатна 22');
  await page.screenshot({ path: `test-results/screenshots/edit-address-form-${isMobile ? 'mobile' : 'desktop'}.png` });
  await dlg.locator('#edFindAddr').click();
  await expect(dlg.locator('.card b')).toHaveText('Наш магазин');
  await expect(dlg.locator('.card small')).toContainText('Канатна, 22');
  await expect(page.locator('.pending')).toHaveCount(1);
  await page.screenshot({ path: `test-results/screenshots/edit-address-${isMobile ? 'mobile' : 'desktop'}.png` });
  await dlg.locator('#edAdd').click();
  await expect(dlg).toContainText('Готово');
  const add = calls.find(c => c.action === 'add').body;
  expect(add.placeId).toBeUndefined();
  expect(add).toMatchObject({ type: 'shop', address: { name: 'Наш магазин', city: 'Одеса', street: 'вулиця Канатна', house: '22', lat: 46.479, lng: 30.742 } });
  expect(errors).toEqual([]);
});

test('ключ не остаётся в адресе, но кнопка есть и после перезагрузки', async ({ page, isMobile }) => {
  await openEdit(page);
  await expect(addButton(page, isMobile)).toBeVisible();
  expect(page.url()).not.toContain('edit=');
  await page.reload(); await page.waitForFunction(() => window.__beermap);
  await expect(addButton(page, isMobile)).toBeVisible();
});

test('владелец: «Прибрати з карти» в карточке точки', async ({ page, isMobile }) => {
  const calls = await openEdit(page);
  const before = await page.evaluate(() => __beermap.cluster.getLayers().length);
  page.on('dialog', d => d.accept());
  const name = await page.evaluate(() => {
    const { markers, places, map } = __beermap;
    const i = places.findIndex(p => p.city === 'Одеса');
    map.setView(places[i].c, 17, { animate: false });
    markers[i].openPopup();
    return places[i].name;
  });
  await page.locator('.leaflet-popup button[data-rm]').click();
  await expect.poll(() => page.evaluate(() => __beermap.cluster.getLayers().length)).toBe(before - 1);
  expect(calls.find(c => c.action === 'remove').body).toMatchObject({ name });
  await expect(page.locator(isMobile ? '#toast' : '#status')).toContainText('прибрано');
});

test('владелец: «Статистика» показывает открытия, маршруты и топ точек', async ({ page, isMobile }) => {
  STATS_PLACE = await (async () => { await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap); return page.evaluate(() => __beermap.places[0].id); })();
  const name = await page.evaluate(() => __beermap.places[0].name);
  await openEdit(page, { check: { ok: true, instant: true, stats: true } });
  await page.locator(isMobile ? '#fabStats' : '#statsBtn').click();
  const dlg = page.locator('#edDlg');
  await expect(dlg.locator('#edTitle')).toHaveText('Статистика');
  await expect(dlg.locator('.stat').first()).toContainText('812');
  await expect(dlg.locator('.stat').nth(1)).toContainText('57');
  await expect(dlg.locator('ol.top li').first()).toContainText(name);
  await expect(dlg.locator('.bars i')).toHaveCount(2);
  await page.screenshot({ path: `test-results/screenshots/stats-${isMobile ? 'mobile' : 'desktop'}.png` });
});

test('счётчики: посетитель шлёт «открыл» и «маршрут», владелец со своей ссылкой не шлёт', async ({ page, context }) => {
  const api = await (async () => { await page.goto(`/${ID}/`); return page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi); })();
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const hits = [];
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1];
    if (action === 'hit') hits.push(JSON.parse(route.request().postData()));
    await route.fulfill({ status: action === 'hit' ? 204 : 200, body: action === 'hit' ? '' : JSON.stringify({ ok: true, instant: true }), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  // на localhost (автотест, разработка) не считаем
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(500);
  expect(hits).toEqual([]);
  // как на настоящем сайте
  await page.addInitScript(() => { window.__beermapCountAnywhere = true; });
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  await expect.poll(() => hits.map(h => h.kind)).toContain('open');
  await page.waitForTimeout(2500); // стартовый облёт к главному городу закрыл бы открытую карточку (на медленной машине CI)
  const id = await page.evaluate(() => { const { markers, places, map } = __beermap; map.setView(places[0].c, 17, { animate: false }); markers[0].openPopup(); return places[0].id; });
  await page.evaluate(() => { document.querySelector('.leaflet-popup a.go').addEventListener('click', e => e.preventDefault()); });
  await page.locator('.leaflet-popup a.go').click();
  await expect.poll(() => hits.find(h => h.kind === 'route')?.place).toBe(id);
  expect(hits.every(h => h.client === ID)).toBe(true);
  // владелец (?edit=) не накручивает
  hits.length = 0;
  await page.goto(`/${ID}/?edit=k`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(800);
  expect(hits).toEqual([]);
});

test('счётчики: карта-пример внутри нашего лендинга не накручивает клиенту «открытия»', async ({ page }) => {
  // Баг из жизни: лендинг dekupyty.com встраивает карту Loca Deserta дважды, каждый заход на главную давал дяде +2 «відкриття»
  const api = await (async () => { await page.goto(`/${ID}/`); return page.evaluate(() => JSON.parse(document.getElementById('map-data').textContent).cfg.editApi); })();
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const hits = [];
  await page.route(`${api}/api/**`, async route => {
    if (route.request().url().endsWith('/api/hit')) hits.push(JSON.parse(route.request().postData()));
    await route.fulfill({ status: 204, body: '', headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.addInitScript(() => { window.__beermapCountAnywhere = true; }); // как на настоящем сайте
  await page.route('**/landing-test.html', route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><iframe src="/${ID}/?embed=1" width="400" height="600"></iframe><iframe src="/${ID}/?embed=1" width="400" height="600"></iframe>` }));
  await page.goto('/landing-test.html');
  await expect.poll(() => page.frames().filter(f => f.url().includes('embed=1')).length).toBe(2);
  for (const f of page.frames().filter(f => f.url().includes('embed=1'))) await f.waitForFunction(() => window.__beermap);
  await page.waitForTimeout(800);
  expect(hits, 'встроенная в наш же сайт карта не считается').toEqual([]);
  // сама карта по ссылке по-прежнему считается
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  await expect.poll(() => hits.map(h => h.kind)).toContain('open');
});

test('владелец: «Додати списком» из Excel, проверка списка, выбор из похожих, одна отправка', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const calls = await openEdit(page);
  await addButton(page, isMobile).click();
  const dlg = page.locator('#edDlg');
  await dlg.locator('#edBulk').click();
  await expect(dlg.locator('#edTitle')).toHaveText('Додати списком');
  const excel = ['Назва\tМісто\tАдреса', ...Array.from({ length: 10 }, (_, i) => `Бар ${i}\tОдеса\tГрецька ${i + 1}`), 'Нема Такого\tОдеса\t1', 'Двоє\tОдеса\t2', 'Старий\tОдеса\t3'].join('\n');
  await dlg.locator('#edList').fill(excel);
  await dlg.locator('#edBulkFind').click();
  await expect(dlg.locator('ol.bulk li')).toHaveCount(13);
  expect(calls.filter(c => c.action === 'bulk-resolve').map(c => c.body.lines.length)).toEqual([8, 5]); // пачками по 8, без заголовка
  await expect(dlg.locator('ol.bulk li.bad')).toHaveCount(1);
  await expect(dlg.locator('ol.bulk li.dup')).toContainText('Уже на карті');
  await expect(dlg.locator('#edBulkAdd')).toHaveText('Додати 10');
  await dlg.locator('ol.bulk select[data-c]').selectOption({ index: 2 }); // «Двоє Б»
  await dlg.locator('ol.bulk input[type=checkbox]').first().uncheck();
  await expect(dlg.locator('#edBulkAdd')).toHaveText('Додати 10');
  await page.screenshot({ path: `test-results/screenshots/bulk-${isMobile ? 'mobile' : 'desktop'}.png` });
  await dlg.locator('#edBulkAdd').click();
  await expect(dlg).toContainText('Додано 10 точок');
  const adds = calls.filter(c => c.action === 'bulk-add');
  expect(adds).toHaveLength(1);
  expect(adds[0].body.build).toBe(true);
  expect(adds[0].body.items.map(x => x.placeId)).toContain('ChIJcandB000001');
  expect(adds[0].body.items.map(x => x.placeId)).not.toContain('ChIJold00000001');
  expect(errors).toEqual([]);
});

test('владелец: код для вставки карты на свой сайт', async ({ page, context, isMobile }) => {
  test.skip(isMobile, 'код для сайта копируют с компьютера; на телефоне путь через «Статистику»');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openEdit(page);
  await page.locator('#embedBtn').click();
  const dlg = page.locator('#edDlg');
  await expect(dlg.locator('#edTitle')).toHaveText('Карта на ваш сайт');
  await dlg.locator('[data-h="720"]').click();
  const code = await dlg.locator('#edEmbed').inputValue();
  expect(code).toMatch(new RegExp(`^<iframe src="https://dekupyty\\.com/${ID}/\\?embed=1"`));
  expect(code).toContain('height:720px');
  expect(code).toContain('allow="geolocation; clipboard-write"');
  await dlg.locator('#edCopy').click();
  await expect(dlg.locator('#edCopy')).toHaveText('Скопійовано ✓');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
});

test('вставленная карта (?embed=1): без своей шапки, карта и поиск работают', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`/${ID}/?embed=1`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1500);
  await expect(page.locator('.mhead')).toBeHidden();
  await expect(page.locator('.panel .head')).toBeHidden();
  expect(await page.evaluate(() => __beermap.cluster.getLayers().length)).toBeGreaterThan(0);
  await expect(page.locator(isMobile ? '#fab' : '#near')).toBeVisible();
  expect(errors).toEqual([]);
});
