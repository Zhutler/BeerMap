// Свой значок отдельной точки (client.json → markers): на карте и в списке, у остальных обычный.
import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';

const clients = process.env.CLIENTS ? process.env.CLIENTS.split(',') : existsSync('dist/build-result.json') ? JSON.parse(readFileSync('dist/build-result.json', 'utf8')).ok : [];
const ID = 'nizashcho-myla', OWN = 'salty-horse-kanatna-27';
test.skip(!clients.includes(ID), `нужна собранная ${ID}`);

test('фирменный паб со своим значком, остальные с обычным', async ({ page }) => {
  await page.goto(`/${ID}/?place=${OWN}`); await page.waitForFunction(() => window.__beermap);
  await expect(page.locator('.leaflet-popup')).toContainText('Salty Horse');
  const img = page.locator('.leaflet-marker-icon img[src="marker-salty.png"]'); await expect(img).toHaveCount(1);
  expect(await img.evaluate(i => i.complete && i.naturalWidth > 0)).toBe(true);
  expect(Math.round((await img.boundingBox()).width)).toBe(48);
  expect(await page.evaluate(() => __beermap.places.filter(p => p.icon).map(p => p.id))).toEqual([OWN]);
  if (process.env.SHOTS) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOTS}/sh-${test.info().project.name}.png` }); }
});
