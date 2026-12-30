// Админка: группы, оплата, переключатели, новая ссылка владельца (сервер подменён, логика сервера: tests/unit/billing.test.mjs).
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
const clients = process.env.CLIENTS ? process.env.CLIENTS.split(',') : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
test.skip(!clients.includes('blukach'), 'вместе с blukach: админка одна на всех');
const day = n => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
const C = (id, name, o = {}) => ({ id, name, draft: false, status: 'active', changed: '', note: '', group: 'demo', paidUntil: '', ownerSeen: '', flags: null, live: { today: 0, week: 0, month: 0, routes: 0, calls: 0, last: '' }, ...o });

async function mock(page) {
  const sent = [], list = [C('soon', 'Скоро', { group: 'client', paidUntil: day(2), ownerSeen: day(-1), live: { today: 4, week: 21, month: 72, routes: 6, calls: 2, last: day(0) } }), C('late', 'Поздно <b>', { group: 'client', paidUntil: day(-5) }), C('taps', 'Краны', { flags: { guests: true, barList: false, showcase: true }, live: { today: 1, week: 10, month: 10, routes: 0, calls: 0, last: day(-3) } }), C('mine', 'Своя', { group: 'own', status: 'frozen' })];
  await page.route(/\/admin\/(\?.*)?$/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: readFileSync('admin/index.html', 'utf8') }));
  await page.route('**/admin/pdf.mjs', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync('admin/pdf.mjs', 'utf8') }));
  await page.route('**/admin/pdfjs/*', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(`node_modules/pdfjs-dist/legacy/build/${r.request().url().split('/').pop()}`, 'utf8') }));
  await page.route('https://edit.dekupyty.com/api/admin/**', r => { const a = r.request().url().split('/admin/')[1], b = JSON.parse(r.request().postData()), c = list.find(x => x.id === b.client); sent.push({ a, ...b });
    const reply = b.adminKey !== 'boss' ? { ok: false, error: 'Невірний ключ адмінки.' } : { list: () => ({ ok: true, clients: list }), pay: () => ({ ok: true, paidUntil: b.until ?? day(33) }), group: () => ({ ok: true, group: b.group }), flag: () => ({ ok: true, flags: { ...c.flags, [b.flag]: b.on } }), 'owner-link': () => ({ ok: true, key: 'newkey1234567890abcd' }), set: () => ({ ok: true }) }[a]();
    return r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(reply) }); });
  page.on('dialog', d => d.accept()); await page.goto('/admin/#boss'); return sent;
}
const row = (page, id) => page.locator(`.row[data-id="${id}"]`), one = (page, id) => page.locator(`.main [data-id="${id}"]`);
/** вкладка → карта; на телефоне список и карта – разные экраны */
async function openMap(page, tab, id) { const back = page.locator('[data-back]'); if (await back.isVisible()) await back.click(); await page.locator(`[data-tab="${tab}"]`).click(); await row(page, id).click(); await expect(one(page, id)).toBeVisible(); return one(page, id); }
test('список и вкладки, что сделать, сроки, оплата, переключатели, ссылка владельца', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message)); const sent = await mock(page);
  await expect(page.locator('.tabs button')).toHaveText([/Клиенты 2/, /Демо 1/, /Свои 1/]); expect(page.url()).not.toContain('boss');
  await expect(page.locator('.todo li')).toHaveText([/Скоро: осталось 2 дня/, /Поздно <b>: просрочено на 5 дней/]);
  await expect(page.locator('.row')).toHaveCount(2); await expect(row(page, 'late')).toContainText('Просрочено на 5 дней'); await expect(row(page, 'late')).toContainText('Поздно <b>'); await expect(row(page, 'soon')).toContainText('21за неделю');
  const shot = async n => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${n}-${test.info().project.name}.png`, fullPage: true }); }; await shot('list');
  // из «Нужно сделать» сразу на карту; «назад» браузера возвращает к списку
  await page.locator('.todo li button').first().click(); let c = one(page, 'soon'); await expect(c.locator('.pay.soon')).toContainText('Осталось 2 дня'); await expect(c).toContainText('4сегодня'); await expect(c).toContainText('вчера'); await shot('one');
  expect(page.url()).toContain('?c=soon'); await page.goBack(); await expect(row(page, 'soon')).toBeVisible(); await expect(page.locator('.main [data-id]')).toHaveCount(0);
  await row(page, 'soon').click(); await expect(page.locator('.side')).toBeVisible({ visible: !isMobile });
  await c.locator('[data-pay="1"]').click(); await expect(c.locator('.pay.ok')).toContainText('Оплачено до'); expect(sent.at(-1)).toMatchObject({ a: 'pay', client: 'soon', months: 1 });
  await page.reload(); await expect(one(page, 'soon')).toBeVisible();
  c = await openMap(page, 'demo', 'taps'); await expect(c.locator('.pay')).toHaveCount(0); await c.locator('[data-flag="barList"]').check();
  await expect(c.locator('[data-flag="barList"]')).toBeChecked(); expect(sent.at(-1)).toMatchObject({ a: 'flag', flag: 'barList', on: true });
  await c.locator('[data-owner]').click(); await expect(c.locator('.link')).toHaveText('https://dekupyty.com/taps/?edit=newkey1234567890abcd');
  await c.locator('[data-group]').selectOption('client'); await expect(page.locator('[data-tab="client"]')).toHaveText(/Клиенты 3/); await expect(c.locator('.pay')).toContainText('Срок оплаты не указан');
  c = await openMap(page, 'own', 'mine'); await expect(c).toContainText('❄ заморожена'); await c.locator('[data-to="active"]').click(); await expect(c).not.toContainText('❄');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
test("неверный ключ: просим ещё раз", async ({ page }) => { await mock(page); await page.evaluate(() => localStorage.setItem("beermap-admin", "nope")); await page.goto("/admin/"); await expect(page.locator(".key")).toContainText("Невірний"); });
test('отчёт броварни: ссылка → проверка → поиск → применить; неузнанные колонки спрашиваем', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message)); await mock(page); const sent = [];
  const src = { url: '', cols: null, auto: false, ran: '', result: null }, P = (id, name, house) => ({ place_id: id, name, type: 'bar', city: 'Одеса', street: 'вулиця Канатна', house });
  const fresh = Array.from({ length: 8 }, (_, i) => ({ key: `k${i}`, name: `Бар ${i} <b>`, city: 'Одеса', addr: `Канатна ${i}` })); let applied = false;
  await page.route('https://edit.dekupyty.com/api/admin/report**', async r => { const a = r.request().url().split('/admin/')[1], b = JSON.parse(r.request().postData()); sent.push({ a, ...b });
    const base = { header: ['Щось', 'Де'], sample: [['Бар', 'Канатна 1']], row: 0 };
    const reply = { report: () => ({ source: src, email: 'bot@x.com' }), 'report-save': () => { Object.assign(src, { url: b.url ?? src.url, auto: b.auto ?? src.auto }); return { source: { ...src } }; },
      'report-check': () => b.cols ? { ...base, cols: b.cols.cols, total: 10, noAddress: 1, onMap: applied ? 9 : 2, skipped: 0, link: [{ key: 'l', ref: 'r', name: 'Є' }], fresh: applied ? [] : fresh, gone: applied ? [] : [{ key: 'g', name: 'Пішов', since: '2027-01-01' }], guard: false } : { ...base, need: true },
      'report-find': () => ({ results: b.rows.map((x, i) => x.key === 'k1' ? { key: x.key, candidates: [P('pl_other', 'Інший', '1')] } : x.key === 'k7' ? { key: x.key, address: { name: x.name, address: 'вулиця Канатна, 7, Одеса' } } : { key: x.key, sure: true, place: P(`pl_${x.key}`, x.name, i) }) }),
      'report-apply': () => { applied = true; return { added: b.add.map(x => x.name), removed: b.remove ? ['Пішов'] : [], failed: [] }; } }[a]();
    return r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, ...reply }) }); });
  const c = await openMap(page, 'demo', 'taps'); await c.locator('[data-rep="open"]').click();
  await expect(c.locator('.rep code')).toHaveText('bot@x.com'); await c.locator('[data-rurl]').fill('https://docs.google.com/spreadsheets/d/abc'); await c.locator('[data-rep="check"]').click();
  await expect(c.locator('.rep')).toContainText('Не узнали колонки'); await c.locator('[data-col="name"]').selectOption('0'); await c.locator('[data-col="address"]').selectOption('1'); await c.locator('[data-rep="cols"]').click();
  await expect(c.locator('.rep')).toContainText('новых 8, пропало 1'); await c.locator('[data-rep="find"]').click(); await expect(c.locator('[data-rep="apply"]')).toBeVisible();
  expect(sent.filter(x => x.a === 'report-find').map(x => x.rows.length)).toEqual([6, 2]);
  await expect(c.locator('[data-pick="1"]')).toHaveValue('ask'); await expect(c.locator('[data-name="7"]')).toBeHidden(); await c.locator('[data-pick="7"]').selectOption('abar'); await c.locator('[data-name="7"]').fill(''); await c.locator('[data-rep="apply"]').click(); expect(sent.some(x => x.a === 'report-apply')).toBe(false); await c.locator('[data-name="7"]').fill('Сьомий'); await c.locator('[data-pick="0"]').selectOption('skip');
  if (process.env.SHOTS) await c.screenshot({ path: `${process.env.SHOTS}/report-${test.info().project.name}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await c.locator('[data-rep="apply"]').click(); await expect(c.locator('.rep')).toContainText('Готово: добавлено 6, убрано 1');
  const ap = sent.find(x => x.a === 'report-apply'); expect(ap.skip.map(x => x.key)).toEqual(['k0']); expect(ap.ask.map(x => x.key)).toEqual(['k1']); expect(ap.remove).toEqual(['g']); expect(ap.add.at(-1)).toMatchObject({ key: 'k7', type: 'bar', address: { name: 'Сьомий' } });
  await c.locator('[data-rauto]').check(); await expect(c.locator('.rep')).toContainText('Ещё не запускалось'); expect(sent.at(-1)).toMatchObject({ a: 'report-save', auto: true }); expect(errors).toEqual([]);
});
test('отчёт файлом: xlsx как из 1С, csv в windows-1251, pdf, старый xls и битый файл объясняем', async ({ page }) => {
  await mock(page); const texts = [];
  await page.route('https://edit.dekupyty.com/api/admin/report**', r => { const b = JSON.parse(r.request().postData()), check = r.request().url().endsWith('report-check'); if (check) texts.push(b.text);
    return r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(check ? { ok: true, header: ['А'], sample: [], row: 0, cols: { name: 0 }, total: 9, noAddress: 0, onMap: 8, skipped: 0, link: [], fresh: [], gone: [{ key: 'g', name: 'Пішов' }], guard: false } : { ok: true, source: { url: '', auto: false }, email: 'b@x' }) }); });
  const c = await openMap(page, 'demo', 'taps'), file = c.locator('[data-rfile]'); await c.locator('[data-rep="open"]').click();
  await file.setInputFiles('tests/fixtures/report/1c.xlsx'); await expect(c.locator('.rep')).toContainText('В отчёте 9 точек');
  expect(texts[0]).toBe('\tЗвіт за грудень\n\tКонтрагент\tТоргова точка\tАдреса доставки\tСума\n1\tФОП Тест\tКрила & Ко\tОдеса, Корольова 79\t100.5\n2\tФОП Петренко І.І. "Хміль"\t\tОдеса, Канатна 27\t7');
  await expect(c.locator('[data-gone]')).not.toBeChecked(); await expect(c.locator('[data-rsheet] option:checked')).toHaveText('Відвантаження (4)');
  await c.locator('[data-rep="check"]').click(); await expect.poll(() => texts.length).toBe(2); expect(texts[1]).toBe(texts[0]); await expect(c.locator('[data-rep="check"]')).toBeEnabled(); // дождались перерисовки
  if (process.env.SHOTS) await c.locator('.rep').screenshot({ path: `${process.env.SHOTS}/file-${test.info().project.name}.png` });
  await file.setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from([0xcd, 0xe0, 0xe7, 0xe2, 0xe0, 0x3b, 0x22, 0xc0, 0x3b, 0xc1, 0x22]) }); await expect.poll(() => texts[2]).toBe('Назва\tА;Б');
  for (const [b, say] of [[[0xd0, 0xcf, 0x11, 0xe0], 'сохраните как .xlsx'], [[0x25, 0x50, 0x44, 0x46], 'PDF повреждён'], [[0x50, 0x4b, 3, 4, 0], 'повреждён']]) { await file.setInputFiles({ name: 'x', mimeType: 'x/x', buffer: Buffer.from(b) }); await expect(c.locator('.warn.bad')).toContainText(say); }
  await file.setInputFiles('tests/fixtures/report/lines.pdf'); await expect.poll(() => texts.length).toBe(4); expect(texts[3]).toContain('\n3\tФОП Вигаданий П.П.\t\t65012, Одеська обл., м. Одеса, вул. Рішельєвська, буд. 68, приміщення 101\t32\n');
});
