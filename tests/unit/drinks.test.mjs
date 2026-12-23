// «Детальніше»: карточки напитков владельца в D1 (node:sqlite под интерфейсом D1), воркер с подменённой сетью.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle, hashKey } from '../../worker/index.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function setup() {
  const db = new DatabaseSync(':memory:');
  const STATS = { prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }) }) }) };
  const env = { STATS, ADMIN_KEY_HASH: await hashKey('boss') };
  const configs = { 'test-drinks': { name: 'Тест', editKeyHash: await hashKey('k1') }, other: { name: 'Інший', editKeyHash: await hashKey('k2') } };
  const real = globalThis.fetch;
  globalThis.fetch = async url => {
    const m = String(url).match(/\/clients\/([^/]+)\/client\.json/);
    return m && configs[m[1]] ? new Response(JSON.stringify(configs[m[1]])) : new Response('404', { status: 404 });
  };
  const post = (path, body) => handle(new Request(`https://w.test/api/${path}`, { method: 'POST', body: JSON.stringify(body) }), env);
  const get = path => handle(new Request(`https://w.test/api/${path}`), env);
  return { post, get, db, env, restore: () => { globalThis.fetch = real; } };
}

test('напитки: владелец добавляет с фото, гости видят список и картинку, чужой ключ и чужой клиент не могут удалить', async () => {
  const { post, get, restore } = await setup();
  try {
    assert.deepEqual((await (await get('drinks?client=test-drinks')).json()).drinks, []);
    assert.equal((await post('drink-add', { client: 'test-drinks', key: 'wrong', title: 'X' })).status, 403);
    assert.match((await (await post('drink-add', { client: 'test-drinks', key: 'k1', title: '  ' })).json()).error, /назву/);
    assert.match((await (await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'X', photo: 'javascript:alert(1)' })).json()).error, /картинкою/);
    const a = await (await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'Classic Mead', style: 'Мед • класичний', abv: '12%', volume: '0,375 л', text: 'Чистий смак меду', photo: PNG })).json();
    assert.equal(a.ok, true);
    await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'Cherry Melomel' });
    const list = (await (await get('drinks?client=test-drinks')).json()).drinks;
    assert.deepEqual(list.map(d => d.title), ['Classic Mead', 'Cherry Melomel'], 'порядок добавления');
    assert.equal(list[0].photo, `https://w.test/api/drink-photo/${a.drink.id}`);
    assert.equal(list[1].photo, '', 'без фото: пустая ссылка, а не битая картинка');
    const ph = await get(`drink-photo/${a.drink.id}`);
    assert.equal(ph.headers.get('Content-Type'), 'image/png');
    assert.equal(new Uint8Array(await ph.arrayBuffer())[1], 0x50, 'настоящий PNG');
    assert.equal((await get('drink-photo/nope')).status, 404);
    // другой клиент не видит и не удаляет чужие напитки
    assert.deepEqual((await (await get('drinks?client=other')).json()).drinks, []);
    assert.equal((await post('drink-remove', { client: 'other', key: 'k2', id: a.drink.id })).status, 404);
    assert.equal((await (await post('drink-remove', { client: 'test-drinks', key: 'k1', id: a.drink.id })).json()).ok, true);
    assert.deepEqual((await (await get('drinks?client=test-drinks')).json()).drinks.map(d => d.title), ['Cherry Melomel']);
    assert.equal((await get('drinks?client=nope')).status, 404);
  } finally { restore(); }
});

test('напитки: заморожен (не продлил) → добавлять и удалять нельзя, гости карточки видят', async () => {
  const { post, get, restore } = await setup();
  try {
    await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'Classic Mead' });
    await post('admin/set', { adminKey: 'boss', client: 'test-drinks', status: 'frozen' });
    assert.equal((await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'Ще один' })).status, 402);
    const id = (await (await get('drinks?client=test-drinks')).json()).drinks[0].id;
    assert.equal((await post('drink-remove', { client: 'test-drinks', key: 'k1', id })).status, 402);
    assert.equal((await (await get('drinks?client=test-drinks')).json()).drinks.length, 1);
  } finally { restore(); }
});

test('личная страница /my/<slug>: отдаётся только по точному адресу и закрыта от поиска; без таблицы – 404, а не ошибка', async () => {
  const { db, env, restore } = await setup();
  try {
    const my = slug => handle(new Request(`https://w.test/my/${slug}`), env), slug = 'a1b2c3d4e5f6a7b8c9d0';
    assert.equal((await my(slug)).status, 404);
    db.exec('CREATE TABLE pages (slug TEXT PRIMARY KEY, html TEXT)');
    db.prepare('INSERT INTO pages VALUES (?, ?)').run(slug, '<p>привіт</p>');
    const r = await my(slug);
    assert.equal(r.status, 200); assert.equal(await r.text(), '<p>привіт</p>');
    assert.match(r.headers.get('X-Robots-Tag'), /noindex/); assert.match(r.headers.get('Content-Type'), /text\/html/);
    for (const bad of ['', 'a1b2c3d4e5f6a7b8c9d1', '%25', slug + '0']) assert.equal((await my(bad)).status, 404, bad);
  } finally { restore(); }
});
