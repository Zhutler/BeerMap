// Статистика: настоящий SQLite (node:sqlite) под интерфейсом D1, воркер с подменённой сетью.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { recordHit, readStats } from '../../worker/stats.mjs';
import { handle, hashKey } from '../../worker/index.mjs';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE hits (client TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, place TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (client, day, kind, place))");
  return {
    raw: db,
    prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }) }) }),
  };
}

test('счётчики: суммируются по дням, точка только у маршрута/«Поділитися», мусор отбрасывается', async () => {
  const db = d1();
  for (let i = 0; i < 3; i++) await recordHit(db, 'nzm', { kind: 'open' });
  await recordHit(db, 'nzm', { kind: 'route', place: 'budupivo-bolharska-87a' });
  await recordHit(db, 'nzm', { kind: 'route', place: 'budupivo-bolharska-87a' });
  await recordHit(db, 'nzm', { kind: 'route', place: 'shanson-fontanska-doroha-153' });
  await recordHit(db, 'nzm', { kind: 'open', place: 'не-должно-сохраниться' });
  assert.equal(await recordHit(db, 'nzm', { kind: 'drop table' }), false);
  await recordHit(db, 'ld', { kind: 'open' }); // другой клиент не смешивается
  const s = await readStats(db, 'nzm', 30);
  assert.deepEqual(s.totals, { open: 4, route: 3, share: 0, near: 0, order: 0, call: 0, drinks: 0, taps: 0 });
  assert.equal(s.byDay.length, 1); assert.equal(s.byDay[0].n, 4);
  assert.deepEqual(s.topRoutes.map(r => [r.place, r.n]), [['budupivo-bolharska-87a', 2], ['shanson-fontanska-doroha-153', 1]]);
  assert.equal(db.raw.prepare("SELECT COUNT(*) c FROM hits WHERE place != '' AND kind = 'open'").get().c, 0);
});

test('звонки в магазин: считаются по точкам, отдельный топ', async () => {
  const db = d1();
  assert.equal(await recordHit(db, 'dp', { kind: 'drinks' }), true); // окно «Наше пиво», без точки
  for (const place of ['dim-pyva-1', 'dim-pyva-2', 'dim-pyva-1']) assert.equal(await recordHit(db, 'dp', { kind: 'call', place }), true);
  const s = await readStats(db, 'dp', 30);
  assert.equal(s.totals.call, 3); assert.equal(s.totals.drinks, 1); assert.deepEqual(s.topRoutes, []);
  assert.deepEqual(s.topCalls.map(r => [r.place, r.n]), [['dim-pyva-1', 2], ['dim-pyva-2', 1]]);
});

test('воркер: /api/hit без ключа, /api/stats только с ключом владельца', async () => {
  const db = d1();
  const real = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/clients/nizashcho-myla/client.json')
    ? new Response(JSON.stringify({ name: 'НЗМ', editKeyHash: await hashKey('k') })) : new Response('404', { status: 404 });
  const call = (path, body) => handle(new Request(`https://w.test/api/${path}`, { method: 'POST', body: JSON.stringify({ client: 'nizashcho-myla', ...body }) }), { STATS: db });
  try {
    assert.equal((await call('hit', { kind: 'open' })).status, 204);
    assert.equal((await call('hit', { kind: 'route', place: 'x-1' })).status, 204);
    assert.equal((await call('stats', { key: 'wrong' })).status, 403);
    const s = await (await call('stats', { key: 'k' })).json();
    assert.equal(s.ok, true);
    assert.deepEqual(s.totals, { open: 1, route: 1, share: 0, near: 0, order: 0, call: 0, drinks: 0, taps: 0 });
    assert.equal((await call('hit', { client: 'nope', kind: 'open' })).status, 404);
  } finally { globalThis.fetch = real; }
});
