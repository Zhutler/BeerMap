// Админка: группы, оплата, переключатели, новая ссылка владельца (сервер подменён, логика сервера: tests/unit/billing.test.mjs).
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
const clients = process.env.CLIENTS ? process.env.CLIENTS.split(',') : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
test.skip(!clients.includes('blukach'), 'вместе с blukach: админка одна на всех');
const day = n => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
const C = (id, name, o = {}) => ({ id, name, draft: false, status: 'active', changed: '', note: '', group: 'demo', paidUntil: '', ownerSeen: '', flags: null, live: { today: 0, week: 0, month: 0, routes: 0, calls: 0, last: '' }, ...o });

async function mock(page) {
  const sent = [], list = [C('soon', 'Скоро', { group: 'client', paidUntil: day(2), ownerSeen: day(-1), live: { today: 4, week: 21, month: 72, routes: 6, calls: 2, last: day(0) } }), C('late', 'Поздно <b>', { group: 'client', paidUntil: day(-5) }), C('taps', 'Краны', { flags: { guests: true, barList: false, showcase: true }, live: { today: 1, week: 10, month: 10, routes: 0, calls: 0, last: day(-3) } }), C('mine', 'Своя', { group: 'own', status: 'frozen' })];
  await page.route('**/admin/', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: readFileSync('admin/index.html', 'utf8') }));
  await page.route('https://edit.dekupyty.com/api/admin/**', r => { const a = r.request().url().split('/admin/')[1], b = JSON.parse(r.request().postData()), c = list.find(x => x.id === b.client); sent.push({ a, ...b });
    const reply = b.adminKey !== 'boss' ? { ok: false, error: 'Невірний ключ адмінки.' } : { list: () => ({ ok: true, clients: list }), pay: () => ({ ok: true, paidUntil: b.until ?? day(33) }), group: () => ({ ok: true, group: b.group }), flag: () => ({ ok: true, flags: { ...c.flags, [b.flag]: b.on } }), 'owner-link': () => ({ ok: true, key: 'newkey1234567890abcd' }), set: () => ({ ok: true }) }[a]();
    return r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(reply) }); });
  page.on('dialog', d => d.accept()); await page.goto('/admin/#boss'); return sent;
}
test('группы, сроки, оплата, переключатели, ссылка владельца', async ({ page }) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message)); const sent = await mock(page); const c = id => page.locator(`[data-id="${id}"]`);
  await expect(page.locator('h2')).toHaveText([/Клиенты 2/, /Демо, ждём ответа 1/, /Свои и тестовые 1/]); expect(page.url()).not.toContain('boss');
  await expect(c('late').locator('.pay.late')).toContainText('Просрочено на 5 дней'); await expect(c('late').locator('h3')).toContainText('Поздно <b>');
  await expect(c('soon').locator('.pay.soon')).toContainText('Осталось 2 дня'); await expect(c('soon')).toContainText('4 сегодня'); await expect(c('soon')).toContainText('вчера');
  await c('soon').locator('[data-pay="1"]').click(); await expect(c('soon').locator('.pay.ok')).toContainText('Оплачено до'); expect(sent.at(-1)).toMatchObject({ a: 'pay', client: 'soon', months: 1 });
  await expect(c('taps').locator('.pay')).toHaveCount(0); await c('taps').locator('summary').click(); await c('taps').locator('[data-flag="barList"]').check();
  await expect(c('taps').locator('[data-flag="barList"]')).toBeChecked(); expect(sent.at(-1)).toMatchObject({ a: 'flag', flag: 'barList', on: true });
  await c('taps').locator('[data-owner]').click(); await expect(c('taps').locator('.link')).toHaveText('https://dekupyty.com/taps/?edit=newkey1234567890abcd');
  await c('taps').locator('[data-group]').selectOption('client'); await expect(page.locator('h2').first()).toHaveText(/Клиенты 3/);
  await expect(c('mine')).toContainText('заморожен'); await c('mine').locator('summary').click(); await c('mine').locator('[data-to="active"]').click(); await expect(c('mine')).not.toContainText('❄');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
test("неверный ключ: просим ещё раз", async ({ page }) => { await mock(page); await page.evaluate(() => localStorage.setItem("beermap-admin", "nope")); await page.goto("/admin/"); await expect(page.locator(".key")).toContainText("Невірний"); });
