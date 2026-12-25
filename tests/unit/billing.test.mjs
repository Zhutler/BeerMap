// Абонплата: заморозка клиента за неуплату и админка сервиса. Настоящий SQLite (node:sqlite) под интерфейсом D1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle, hashKey } from '../../worker/index.mjs';
import { addMonths, pay, setGroup, flagsOf } from '../../worker/accounts.mjs';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE hits (client TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, place TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (client, day, kind, place))");
  return { prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a), all: async () => ({ results: db.prepare(sql).all(...a) }) }) }) };
}

async function setup() {
  const db = d1();
  const env = { STATS: db, ADMIN_KEY_HASH: await hashKey('boss'), DISPATCH_TOKEN: 'gh-token' };
  const configs = { 'loca-deserta': { name: 'Loca Deserta', editKeyHash: await hashKey('k1') }, honir: { name: 'Гонір', editKeyHash: await hashKey('k2') }, krany: { name: 'Крани', editKeyHash: await hashKey('k3'), about: { taps: true } } };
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
    assert.deepEqual(r.clients.map(c => [c.id, c.status]), [['loca-deserta', 'active'], ['honir', 'active'], ['krany', 'active']]);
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

test('оплата: месяц и год от прежнего срока, короткие месяцы, долгий перерыв', async () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28'); assert.equal(addMonths('2027-12-15', 1), '2028-01-15'); assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
  const db = d1();
  assert.deepEqual(await pay(db, 'a', { until: '2027-01-15' }), { paidUntil: '2027-01-15' });
  assert.equal((await pay(db, 'a', { months: 1 }, '2027-01-17')).paidUntil, '2027-02-15', 'заплатил на два дня позже: день оплаты не сполз');
  assert.equal((await pay(db, 'a', { months: 12 }, '2027-02-10')).paidUntil, '2028-02-15');
  assert.equal((await pay(db, 'a', { months: 1 }, '2028-06-01')).paidUntil, '2028-07-01', 'после долгого перерыва считаем от сегодня');
  assert.equal((await pay(db, 'b', { months: 1 }, '2027-01-10')).paidUntil, '2027-02-10');
  for (const bad of [{ until: '2027-02-31' }, { until: 'завтра' }, { months: 3 }, {}]) assert.ok((await pay(db, 'a', bad)).error, JSON.stringify(bad));
  assert.ok((await setGroup(db, 'a', 'vip')).error);
});

test('админка: группа, живые числа и когда заходил владелец', async () => {
  const { env, post, restore } = await setup();
  try {
    const list = async () => (await (await post('admin/list', { adminKey: 'boss' })).json()).clients.find(c => c.id === 'honir');
    assert.equal((await list()).group, 'demo'); assert.equal((await list()).ownerSeen, '');
    const day = n => new Date(Date.now() - n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
    for (const [d, kind, n] of [[0, 'open', 3], [3, 'open', 4], [20, 'open', 5], [60, 'open', 9], [2, 'route', 2], [9, 'route', 7], [1, 'call', 1]]) await env.STATS.prepare("INSERT INTO hits VALUES ('honir', ?1, ?2, '', ?3)").bind(day(d), kind, n).run();
    await post('admin/group', { adminKey: 'boss', client: 'honir', group: 'client' }); await post('admin/pay', { adminKey: 'boss', client: 'honir', until: '2027-01-15' }); await post('check', { client: 'honir', key: 'k2' });
    const h = await list(); assert.equal(h.group, 'client'); assert.equal(h.paidUntil, '2027-01-15'); assert.equal(h.ownerSeen, day(0));
    assert.deepEqual(h.live, { today: 3, week: 7, month: 12, routes: 2, calls: 1, last: day(0) });
    for (const a of ['group', 'pay', 'flag', 'owner-link']) assert.equal((await post(`admin/${a}`, { adminKey: 'k2', client: 'honir', group: 'own', months: 1 })).status, 403, a);
    assert.equal(JSON.stringify(await list()).includes('keyHash'), false);
  } finally { restore(); }
});

test('новая ссылка владельца работает сразу, старая умирает; чужая карта не задета', async () => {
  const { post, restore } = await setup();
  try {
    const { key } = await (await post('admin/owner-link', { adminKey: 'boss', client: 'honir' })).json(); assert.match(key, /^[A-Za-z0-9_-]{20}$/);
    assert.equal((await post('check', { client: 'honir', key })).status, 200); assert.equal((await post('check', { client: 'honir', key: 'k2' })).status, 403);
    assert.equal((await post('check', { client: 'loca-deserta', key: 'k1' })).status, 200); assert.equal((await post('check', { client: 'loca-deserta', key })).status, 403);
  } finally { restore(); }
});

test('переключатели: действуют на карту и на сервере, без витрины включать нечего', async () => {
  const { post, get, restore } = await setup();
  try {
    assert.deepEqual(flagsOf({}), { guests: false, barList: false, showcase: false }); assert.deepEqual(flagsOf({ about: { taps: true, guests: false } }), { guests: false, barList: false, showcase: true });
    const flag = async (client, flag, on) => post('admin/flag', { adminKey: 'boss', client, flag, on });
    assert.equal((await flag('honir', 'guests', true)).status, 400); assert.equal((await flag('krany', 'admin', true)).status, 400);
    assert.deepEqual((await (await get('drinks?client=krany')).json()).flags, { guests: true, barList: false, showcase: true });
    await flag('krany', 'guests', false); await flag('krany', 'barList', true);
    assert.deepEqual((await (await get('drinks?client=krany')).json()).flags, { guests: false, barList: true, showcase: true });
    assert.equal((await (await post('check', { client: 'krany', key: 'k3' })).json()).flags.barList, true);
    assert.equal((await post('sip', { client: 'krany', place: 'nora', drink: 'x' })).status, 404, 'выключили «П\'ю тут»: сервер отметку не берёт');
  } finally { restore(); }
});
