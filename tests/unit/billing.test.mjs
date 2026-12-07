// Абонплата: заморозка клиента за неуплату и админка сервиса. Настоящий SQLite (node:sqlite) под интерфейсом D1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle, hashKey } from '../../worker/index.mjs';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE hits (client TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, place TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (client, day, kind, place))");
  return { prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }) }) }) };
}

async function setup() {
  const db = d1();
  const env = { STATS: db, ADMIN_KEY_HASH: await hashKey('boss'), DISPATCH_TOKEN: 'gh-token' };
  const configs = { 'loca-deserta': { name: 'Loca Deserta', editKeyHash: await hashKey('k1') }, honir: { name: 'Гонір', editKeyHash: await hashKey('k2') } };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    // как в жизни: анонимные запросы с общих адресов Cloudflare GitHub режет лимитом
    if (u.includes('/contents/clients') && init.headers?.Authorization !== 'Bearer gh-token') return new Response('{"message":"API rate limit exceeded"}', { status: 403 });
    if (u.includes('/contents/clients')) return new Response(JSON.stringify(Object.keys(configs).map(name => ({ name, type: 'dir' })).concat({ name: 'README.md', type: 'file' })));
    const m = u.match(/\/clients\/([^/]+)\/client\.json/);
    return m && configs[m[1]] ? new Response(JSON.stringify(configs[m[1]])) : new Response('404', { status: 404 });
  };
  const post = (path, body) => handle(new Request(`https://w.test/api/${path}`, { method: 'POST', body: JSON.stringify(body) }), env);
  const get = path => handle(new Request(`https://w.test/api/${path}`), env);
  return { env, post, get, restore: () => { globalThis.fetch = real; } };
}

test('админка: без верного ключа ничего, с ключом список клиентов и заморозка', async () => {
  const { post, get, restore } = await setup();
  try {
    assert.equal((await post('admin/list', { adminKey: 'nope' })).status, 403);
    assert.equal((await post('admin/set', { adminKey: 'k1', client: 'honir', status: 'frozen' })).status, 403, 'ключ владельца карты не открывает админку');
    let r = await (await post('admin/list', { adminKey: 'boss' })).json();
    assert.deepEqual(r.clients.map(c => [c.id, c.status]), [['loca-deserta', 'active'], ['honir', 'active']]);
    assert.equal((await post('admin/set', { adminKey: 'boss', client: 'honir', status: 'deleted' })).status, 400);
    assert.equal((await post('admin/set', { adminKey: 'boss', client: 'nope', status: 'frozen' })).status, 404);
    assert.equal((await (await post('admin/set', { adminKey: 'boss', client: 'honir', status: 'frozen', note: 'не оплатил' })).json()).ok, true);
    r = await (await post('admin/list', { adminKey: 'boss' })).json();
    const h = r.clients.find(c => c.id === 'honir');
    assert.equal(h.status, 'frozen'); assert.equal(h.note, 'не оплатил'); assert.match(h.changed, /^\d{4}-\d\d-\d\d$/);
    assert.deepEqual((await (await get('frozen')).json()).frozen, ['honir'], 'ночная сборка узнаёт, кого пропустить');
  } finally { restore(); }
});

test('заморожен: ссылка владельца объясняет, что послугу не продовжено, и ничего не меняет; разморозил, всё вернулось', async () => {
  const { post, restore } = await setup();
  try {
    await post('admin/set', { adminKey: 'boss', client: 'honir', status: 'frozen' });
    const check = await (await post('check', { client: 'honir', key: 'k2' })).json();
    assert.equal(check.ok, true); assert.equal(check.frozen, true);
    assert.match(check.message, /не продовжено/); assert.match(check.contact, /^https:\/\//);
    for (const action of ['resolve', 'add', 'remove', 'bulk-resolve', 'bulk-add', 'stats']) {
      const res = await post(action, { client: 'honir', key: 'k2', url: 'https://maps.app.goo.gl/x', placeId: 'ChIJxxxxxxxxxx' });
      assert.equal(res.status, 402, action);
      assert.match((await res.json()).error, /не продовжено/);
    }
    // чужой ключ по-прежнему «застарів», заморозка не подсказывает посторонним
    assert.equal((await post('check', { client: 'honir', key: 'wrong' })).status, 403);
    // другой клиент не задет
    assert.equal((await (await post('check', { client: 'loca-deserta', key: 'k1' })).json()).frozen, undefined);
    // разморозил
    await post('admin/set', { adminKey: 'boss', client: 'honir', status: 'active' });
    const back = await (await post('check', { client: 'honir', key: 'k2' })).json();
    assert.equal(back.ok, true); assert.equal(back.frozen, undefined);
  } finally { restore(); }
});
