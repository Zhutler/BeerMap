// Поиск: открыты только карты с "search": true, у них адреса текстом и разметка; остальные noindex и не в sitemap.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { seo, writeSearchFiles } from '../../build/seo.mjs';

const P = [{ id: 'a', name: 'Дім </script> Пива', type: 'shop', city: 'Харків', street: 'вулиця Сумська', house: '1', c: [50, 36], tel: '+380500000001' }, { id: 'b', name: 'Дім Пива', type: 'shop', city: 'Харків', street: 'вулиця Сумська', house: '2', c: [50, 36] }, { id: 'c', name: 'Дім Пива', type: 'shop', city: 'Чугуїв', street: 'вулиця Х', house: '3', c: [49.8, 36.7] }];
const C = { name: 'Дім Пива', texts: { title: 'T', subheading: 'S' } }, U = 'https://dekupyty.com/dim/';

test('по умолчанию карта закрыта для поиска, тексты прежние', () => {
  const s = seo(C, P, U);
  assert.match(s.head, /noindex/); assert.equal(s.title, 'T'); assert.equal(s.description, 'S'); assert.equal(s.body, ''); assert.doesNotMatch(s.head, /ld\+json/);
});
test('search: true – заголовок с городом, число точек, адреса текстом, разметка не рвёт страницу', () => {
  const s = seo({ ...C, search: true }, P, U), title = xs => seo({ ...C, search: true }, xs, U).title;
  assert.equal(title([...P, P[0]]), 'Дім Пива: де купити у місті Харків – адреси на карті');
  assert.equal(title([P[0], P[2]]), 'Дім Пива: де купити – адреси на карті', 'точки в разных городах: город не пишем');
  assert.match(s.description, /^Дім Пива на карті: 3 магазини\. Харків, Чугуїв\./);
  assert.match(s.body, /<h2>Харків<\/h2><ul><li>Дім &lt;\/script&gt; Пива, вулиця Сумська, 1<\/li>/);
  const ld = s.head.match(/ld\+json">([\s\S]*?)<\/script>/)[1], j = JSON.parse(ld);
  assert.equal(j.numberOfItems, 3); assert.equal(j.itemListElement[0].item.telephone, '+380500000001'); assert.equal(j.itemListElement[2].item.address.addressLocality, 'Чугуїв'); assert.equal(j.itemListElement[1].item.url, `${U}?place=b`);
});
test('sitemap: лендинги и только открытые карты', () => {
  const d = mkdtempSync(join(tmpdir(), 'seo-'));
  try {
    for (const [id, r] of [['open', 'index,follow'], ['demo', 'noindex']]) { mkdirSync(join(d, id)); writeFileSync(join(d, id, 'build.json'), '{}'); writeFileSync(join(d, id, 'index.html'), `<meta name="robots" content="${r}">`); }
    mkdirSync(join(d, 'admin')); writeFileSync(join(d, 'admin', 'index.html'), '');
    assert.deepEqual(writeSearchFiles(d, 'https://x.ua', ['', 'kava']), ['https://x.ua/', 'https://x.ua/kava/', 'https://x.ua/open/']);
    assert.match(readFileSync(join(d, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/x\.ua\/sitemap\.xml/); assert.doesNotMatch(readFileSync(join(d, 'sitemap.xml'), 'utf8'), /demo|admin/);
  } finally { rmSync(d, { recursive: true }); }
});
