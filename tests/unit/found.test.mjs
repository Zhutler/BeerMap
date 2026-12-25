// «Ваше пиво випили в …»: список владельцу, «Ні» запоминаем, карточка Google только рядом с местом на табке.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle, hashKey } from '../../worker/index.mjs';
import { resolveFound } from '../../worker/found.mjs';

const X = { venue: '/v/pub/2', name: 'ProRock Pub', address: 'Київ, м. Київ', c: [50.44, 30.51], at: '2026-12-20', beers: ['A'], n: 1 };
test('владелец видит новые места, отвеченные пропадают; без ключа и без untappd ничего', async () => {
  const db = new DatabaseSync(':memory:'), STATS = { prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }) }) }) };
  const cfg = { a: { name: 'A', editKeyHash: await hashKey('k'), about: { taps: true, untappd: { page: 'Aa' } } }, b: { name: 'B', editKeyHash: await hashKey('k'), about: { taps: true } } };
  const real = globalThis.fetch;
  globalThis.fetch = async u => { const c = String(u).match(/clients\/(\w+)\/client/), d = String(u).match(/untappd\/(\w+)\.json/);
    return c && cfg[c[1]] ? Response.json(cfg[c[1]]) : d ? Response.json({ page: 'Aa', taps: [], found: [X, { ...X, venue: '/v/bar/3', name: 'Бар' }] }) : new Response('', { status: 404 }); };
  const post = async (path, body) => { const r = await handle(new Request(`https://w.test/api/${path}`, { method: 'POST', body: JSON.stringify(body) }), { STATS }); return { status: r.status, ...await r.json() }; };
  try {
    assert.equal((await post('found', { client: 'a', key: 'x' })).status, 403);
    assert.deepEqual((await post('found', { client: 'b', key: 'k' })).found, []);
    assert.deepEqual((await post('found', { client: 'a', key: 'k' })).found.map(x => x.name), ['ProRock Pub', 'Бар']);
    assert.equal((await post('found-done', { client: 'a', key: 'k', venue: '<b>' })).status, 422);
    assert.equal((await post('found-done', { client: 'a', key: 'k', venue: X.venue })).ok, true);
    assert.deepEqual((await post('found', { client: 'a', key: 'k' })).found.map(x => x.name), ['Бар']);
    assert.equal((await post('found-find', { client: 'a', key: 'k', venue: X.venue })).status, 404);
  } finally { globalThis.fetch = real; }
});
test('карточка Google: рядом – берём, тёзку в другом конце города – нет, другое название – спросить', async () => {
  const near = { name: 'ProRock Pub', lat: 50.4401, lng: 30.5101 }, far = { name: 'ProRock Pub', lat: 50.5, lng: 30.6 };
  assert.deepEqual(await resolveFound(X, { resolve: async () => ({ place: near }) }), { place: near });
  assert.match((await resolveFound(X, { resolve: async () => ({ place: far }) })).error, /ProRock Pub/);
  assert.deepEqual(await resolveFound(X, { resolve: async () => ({ candidates: [far, near] }) }), { candidates: [near] });
});
