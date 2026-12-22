// Следы от человека к ближайшему заведению (images.trail) – опция клиента.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS
  ? process.env.CLIENTS.split(',')
  : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ME = { latitude: 49.8372, longitude: 24.0225 }; // Львів, біля Цитаделі
const near = async (page, id, isMobile) => {
  await page.goto(`/${id}/`); await page.waitForFunction(() => window.__beermap); await page.waitForTimeout(1500);
  await page.locator(isMobile ? '#fab' : '#near').click();
};

test.describe('blukach', () => {
  test.skip(!clients.includes('blukach'), 'нужна собранная blukach');
  test.use({ geolocation: ME, permissions: ['geolocation'] });
  test('«Що поруч»: следы ведут от человека к ближайшему, переживают зум, клик по точке ведёт к ней', async ({ page, isMobile }) => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await near(page, 'blukach', isMobile);
    await expect(page.locator('.step').first()).toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(3500);
    const g = await page.evaluate(me => { const { map, places } = __beermap; const pt = c => map.latLngToContainerPoint(c);
      const n = places.map(p => ({ p, d: map.distance(me, p.c) })).sort((a, b) => a.d - b.d)[0].p, box = document.getElementById('map').getBoundingClientRect();
      const s = [...document.querySelectorAll('.step')].map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2 - box.x, r.y + r.height / 2 - box.y]; });
      const a = pt(me), b = pt(n.c), d = (x, y) => Math.hypot(x[0] - y.x, x[1] - y.y);
      return { n: s.length, first: d(s[0], a), last: d(s.at(-1), b), total: a.distanceTo(b), monotone: s.every((x, i) => !i || d(x, b) < d(s[i - 1], b) + 2), opacity: getComputedStyle(document.querySelector('.step:last-child img') || document.querySelector('.step img')).opacity }; }, [ME.latitude, ME.longitude]);
    expect(g.n).toBeGreaterThan(1); expect(g.first).toBeLessThan(g.total / 2); expect(g.last).toBeLessThan(60); expect(g.monotone).toBe(true); expect(+g.opacity).toBeGreaterThan(.5);
    await page.evaluate(() => __beermap.map.setZoom(__beermap.map.getZoom() + 1, { animate: false }));
    await expect.poll(() => page.locator('.step.still').count()).toBeGreaterThan(g.n);
    expect(await page.locator('.step:not(.still)').count()).toBe(0);
    await page.evaluate(() => __beermap.markers[7].fire('click'));
    await expect(page.locator('.step:not(.still)').first()).toBeAttached();
    expect(errors).toEqual([]);
  });
});

test('клиент без images.trail: следов нет', async ({ page, isMobile, context }) => {
  const id = clients.find(c => c === 'loca-deserta'); test.skip(!id, 'нужна loca-deserta');
  await context.grantPermissions(['geolocation']); await context.setGeolocation(ME);
  await near(page, id, isMobile); await page.waitForTimeout(3000);
  expect(await page.locator('.step').count()).toBe(0);
});
