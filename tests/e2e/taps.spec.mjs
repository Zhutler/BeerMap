// «Що тут ллють» (about.taps): гость видит свежие отметки в карточке и ищет, где есть напиток; владелец отмечает тапом.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'blukach';
test.skip(!clients.includes(ID), 'нужна собранная blukach');
const DRINKS = ['Вирій', 'Довга історія', 'Читанка'].map((title, i) => ({ id: `d${i}`, title, style: 'IPA', abv: '5%', volume: '0,33 л', text: '', photo: '' }));
const ago = n => new Date(Date.now() - n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

async function setup(page, url = `/${ID}/`) {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const { api, ids } = await page.evaluate(() => ({ api: JSON.parse(document.getElementById('map-data').textContent).cfg.editApi, ids: __beermap.places.map(p => p.id) }));
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  const sent = []; let sips = []; let taps = [{ place: ids[0], drink: 'd0', at: ago(3) }, { place: ids[0], drink: 'd1', at: ago(5) }, { place: ids[1], drink: 'd0', at: ago(1) }, { place: ids[2], drink: 'd0', at: ago(40) }];
  await page.route(`${api}/api/**`, async route => {
    const action = route.request().url().split('/api/')[1].split('?')[0], body = JSON.parse(route.request().postData() || '{}');
    if (action === 'taps') { sent.push(body); taps = body.confirm ? taps.map(t => body.confirm.includes(t.place) ? { ...t, at: ago(0) } : t) : body.place ? [...taps.filter(t => t.place !== body.place), ...body.drinks.map(d => ({ place: body.place, drink: d, at: ago(0) }))] : [...taps.filter(t => t.drink !== body.drink), ...body.places.map(p => ({ place: p, drink: body.drink, at: ago(0) }))]; }
    if (action === 'sip') { sent.push(body); sips = [...sips, { place: body.place, drink: body.drink, at: ago(0), n: 1 }]; }
    await route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(action === 'sip' ? { ok: true, sips } : action === 'drinks' ? { ok: true, drinks: DRINKS, taps, sips } : { ok: true, instant: true, taps }) });
  });
  const loaded = page.waitForResponse(r => r.url().includes('/api/drinks'));
  await page.goto(url); await page.waitForFunction(() => window.__beermap); await loaded; await page.waitForTimeout(1200);
  return { ids, sent };
}
const open = (page, i) => page.evaluate(i => { const { places, markers, map, cluster } = __beermap; document.dispatchEvent(new KeyboardEvent('keydown')); map.closePopup();
  map.setView(places[i].c, 16, { animate: false }); return new Promise(r => setTimeout(() => cluster.zoomToShowLayer(markers[i], () => { markers[i].openPopup(); r(); }), 400)); }, i);

test('гость: кнопка только при свежих отметках, список с датой, «Де знайти» оставляет нужные места', async ({ page, isMobile }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await setup(page);
  await open(page, 2); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop .taps')).toHaveCount(0); // отметке 40 дней
  await open(page, 0); await expect(page.locator('.pop .taps')).toContainText('2'); await expect(page.locator('.pop [data-tapsedit]')).toHaveCount(0);
  await page.locator('.pop .taps').click();
  const dlg = page.locator('#aboutDlg'); await expect(dlg.locator('.drink h4')).toHaveText(['Вирій', 'Довга історія']); await expect(dlg).toContainText('3 дні тому');
  await page.locator('#aboutClose').click();
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click();
  await expect(dlg.locator('.find')).toHaveCount(2); // «Читанки» нигде нет: кнопки нет
  await dlg.locator('.find[data-find="d0"]').click();
  await expect(dlg).toBeHidden(); await expect(page.locator('#only')).toContainText('Вирій');
  await expect.poll(() => page.locator('#list .place').count()).toBe(2);
  await page.locator('#only').click(); await expect(page.locator('#only')).toBeHidden();
  expect(await page.locator('#list .place').count()).toBeGreaterThan(5); expect(errors).toEqual([]);
});

test('ссылка на точку (?place=): карточка открылась раньше отметок и сама их показывает', async ({ page }) => {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const id = await page.evaluate(() => __beermap.places[0].id);
  const { api } = await page.evaluate(() => ({ api: JSON.parse(document.getElementById('map-data').textContent).cfg.editApi }));
  test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  await page.route(`${api}/api/**`, async route => {
    await new Promise(r => setTimeout(r, 4000)); // медленная связь: карточка успевает открыться
    await route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, drinks: DRINKS, taps: [{ place: id, drink: 'd0', at: ago(1) }], sips: [] }) });
  });
  await page.goto(`/${ID}/?place=${id}`);
  await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop .taps')).toHaveCount(0);
  await expect(page.locator('.pop .taps')).toBeVisible({ timeout: 8000 });
});

test('переключатели админки: выключили «П\'ю тут» и витрину – кнопок нет, отметки остались', async ({ page }) => {
  await page.goto(`/${ID}/`); await page.waitForFunction(() => window.__beermap);
  const { api, id } = await page.evaluate(() => ({ api: JSON.parse(document.getElementById('map-data').textContent).cfg.editApi, id: __beermap.places[0].id })); test.skip(!api, 'сборка без BEERMAP_EDIT_API');
  await page.route(`${api}/api/**`, r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: true, flags: { guests: false, barList: false, showcase: false }, drinks: DRINKS, taps: [{ place: id, drink: 'd0', at: ago(1) }], sips: [] }) }));
  await page.goto(`/${ID}/?place=${id}`); await expect(page.locator('.pop .taps')).toBeVisible(); await expect(page.locator('.pop [data-sip]')).toHaveCount(0);
  await expect(page.locator('#aboutMini')).toBeHidden(); await expect(page.locator('#aboutBtn')).toBeHidden();
});

test('владелец: отмечает пиво в точке и точки для пива', async ({ page, isMobile }) => {
  const { ids, sent } = await setup(page, `/${ID}/?edit=k`);
  // отметке 40 дней: карта сама спрашивает, «Ні» ведёт к выбору пива
  const dlg = page.locator('#aboutDlg'); await expect(dlg).toContainText('Ще актуально?'); await expect(dlg.locator('.ask')).toHaveCount(1);
  await page.locator('#aboutClose').click();
  await open(page, 0); await page.locator('.pop [data-tapsedit]').click();
  await expect(page.locator('.pick[aria-pressed="true"]')).toHaveCount(2);
  await page.locator('[data-pick="d2"]').click(); await page.locator('[data-pick="d0"]').click(); await page.locator('#tapSave').click();
  await expect(page.locator('#aboutDlg')).toBeHidden();
  expect(sent[0].place).toBe(ids[0]); expect(sent[0].drinks.sort()).toEqual(['d1', 'd2']);
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click(); await page.locator('[data-where="d2"]').click();
  await expect(page.locator('.pick[aria-pressed="true"]')).toHaveCount(1);
  await page.locator(`[data-pick="${ids[3]}"]`).click(); await page.locator('#tapSave').click();
  await expect(page.locator('#aboutDlg')).toBeHidden(); expect(sent[1].places.sort()).toEqual([ids[0], ids[3]].sort());
});

test('владелец: «Ще актуально?» Так / Ні и «Усе актуально» в карточке', async ({ page }) => {
  const { ids, sent } = await setup(page, `/${ID}/?edit=k`);
  const dlg = page.locator('#aboutDlg'); await expect(dlg.locator('.ask')).toHaveCount(1);
  await dlg.locator('[data-no]').click(); await expect(dlg.locator('.pick[aria-pressed="true"]')).toHaveCount(1); // «Ні»: поправить список
  await page.locator('#aboutClose').click();
  await page.reload(); await page.waitForFunction(() => window.__beermap);
  await dlg.locator('[data-yes]').click(); await expect(dlg).toBeHidden();
  expect(sent).toEqual([expect.objectContaining({ confirm: [ids[2]] })]);
  await page.waitForTimeout(800); await open(page, 0);
  await page.locator('.pop [data-tapsok]').click(); await expect.poll(() => sent.length).toBe(2); expect(sent[1].confirm).toEqual([ids[0]]);
  await open(page, 0); await expect(page.locator('.pop .okd')).toBeVisible(); await expect(page.locator('.pop [data-tapsok]')).toHaveCount(0);
});

test('відмітки з Untappd: тільки де власник мовчить, з підписом і посиланням; застарілі сховані', async ({ page }) => {
  // вшиваем автоотметки в страницу так же, как это делает сборка (build/render.mjs → autoTaps)
  await page.route(`**/${ID}/`, async route => {
    const r = await route.fetch(), html = (await r.text()).replace(/(id="map-data"[^>]*>)([\s\S]*?)(<\/script>)/, (m, a, j, z) => {
      const d = JSON.parse(j), P = d.places.map(p => p.id);
      d.cfg.about.auto = { url: 'https://untappd.com/Test', taps: [{ place: P[0], title: 'Читанка', at: ago(1) }, { place: P[3], title: 'ВИРІЙ', at: ago(2) }, { place: P[3], title: 'Немає у вітрині', at: ago(2) }, { place: P[4], title: 'Вирій', at: ago(30) }] };
      return a + JSON.stringify(d).replace(/</g, '\\u003c') + z;
    });
    await route.fulfill({ response: r, body: html });
  });
  await setup(page);
  const dlg = page.locator('#aboutDlg');
  await open(page, 4); await expect(page.locator('.pop')).toBeVisible(); await expect(page.locator('.pop .taps')).toHaveCount(0);
  await open(page, 3); await expect(page.locator('.pop .taps')).toContainText('1'); await page.locator('.pop .taps').click();
  await expect(dlg.locator('.drink h4')).toHaveText(['Вирій']); await expect(dlg.locator('.tapsnote a')).toHaveAttribute('href', 'https://untappd.com/Test');
  await page.locator('#aboutClose').click();
  await open(page, 0); await page.locator('.pop .taps').click(); // тут отметил сам владелец: его список главнее
  await expect(dlg.locator('.drink h4')).toHaveText(['Вирій', 'Довга історія']); await expect(dlg.locator('.tapsnote')).toContainText('За даними виробника й закладу');
});

test('гость: «П\'ю тут» работает рядом с баром, издалека – нет; координаты никуда не уходят', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  const { ids, sent } = await setup(page); const dlg = page.locator('#aboutDlg');
  const at = await page.evaluate(() => __beermap.places[3].c);
  await context.setGeolocation({ latitude: at[0] + 0.05, longitude: at[1], accuracy: 20 }); // 5 км
  await open(page, 3); await expect(page.locator('.pop .taps')).toHaveCount(0);
  await page.locator('.pop .sip').click(); await dlg.locator('[data-pick="d1"]').click();
  await expect(dlg.locator('#sipMsg')).toContainText('ви не тут'); expect(sent).toEqual([]);
  await context.setGeolocation({ latitude: at[0] + 0.001, longitude: at[1], accuracy: 20 });
  await dlg.locator('[data-pick="d1"]').click(); await expect(dlg).toBeHidden({ timeout: 15000 });
  expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ place: ids[3], drink: 'd1' }); expect(JSON.stringify(sent[0])).not.toMatch(/lat|lng|coord/i);
  await open(page, 3); await page.locator('.pop .taps').click();
  await expect(dlg.locator('.drink h4')).toHaveText(['Довга історія']); await expect(dlg.locator('.tapsnote')).toContainText('За відмітками гостей цієї карти');
});

test('фільтр за сортом: тап по картці → найближче місце з цим напоєм, решта в списку; без геолокації – усі на карті', async ({ page, context, isMobile }) => {
  const { ids } = await setup(page); const dlg = page.locator('#aboutDlg'), msg = page.locator(isMobile ? '#toast' : '#status');
  // без дозволу: показали обидва місця, помилкою не лякаємо
  await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (ok, no) => setTimeout(() => no({ code: 1 }), 50); });
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click();
  await dlg.locator('.drink', { hasText: 'Читанка' }).click(); await expect(dlg).toBeVisible(); // її ніде не відмітили: картка не веде нікуди
  await dlg.locator('.drink', { hasText: 'Вирій' }).locator('h4').click(); await expect(dlg).toBeHidden();
  await expect(page.locator('#only')).toContainText('Вирій'); await page.waitForTimeout(400); await expect(msg).toContainText('2 місця'); await expect(msg).not.toContainText('заборонено');
  await page.locator('#only').click();
  // з геолокацією: поруч із другою точкою, вона й найближча
  const c = await page.evaluate(i => __beermap.places[i].c, 1);
  await page.evaluate(c => { navigator.geolocation.getCurrentPosition = ok => setTimeout(() => ok({ coords: { latitude: c[0] + 0.004, longitude: c[1], accuracy: 20 } }), 50); }, c);
  await page.locator(isMobile ? '#aboutMini' : '#aboutBtn').click(); await dlg.locator('.drink', { hasText: 'Вирій' }).locator('h4').click();
  const name = await page.evaluate(() => __beermap.places[1].name);
  await expect(msg).toContainText('«Вирій» найближче: ' + name); await expect(msg).toContainText('Ще 1 місце');
  await expect.poll(() => page.locator('#list .place').count()).toBe(2); await expect(page.locator('#list .place').first()).toContainText(name);
});
