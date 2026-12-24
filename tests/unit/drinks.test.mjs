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
  const configs = { 'test-drinks': { name: 'Тест', editKeyHash: await hashKey('k1'), about: { taps: true } }, other: { name: 'Інший', editKeyHash: await hashKey('k2') } };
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

test('«Що тут є»: отметки по точке и по напитку, чужие и удалённые напитки не попадают, заморожен – нельзя', async () => {
  const { post, get, db, restore } = await setup();
  try {
    const add = async (client, key, title) => (await (await post('drink-add', { client, key, title })).json()).drink.id;
    const a = await add('test-drinks', 'k1', 'Вирій'), b = await add('test-drinks', 'k1', 'Довга історія'), alien = await add('other', 'k2', 'Чуже');
    const taps = async () => (await (await get('drinks?client=test-drinks')).json()).taps.map(t => `${t.place}:${t.drink === a ? 'a' : t.drink === b ? 'b' : '?'}`).sort();
    const me = { client: 'test-drinks', key: 'k1' };
    assert.deepEqual(await taps(), []);
    assert.equal((await post('taps', { ...me, key: 'wrong', place: 'bar-1', drinks: [a] })).status, 403);
    const r = await (await post('taps', { ...me, place: 'bar-1', drinks: [a, b, alien, 'nope'] })).json();
    assert.equal(r.taps.length, 2); assert.match(r.taps[0].at, /^\d{4}-\d\d-\d\d$/);
    await post('taps', { ...me, drink: a, places: ['bar-2', 'bar-3', "x'; DROP TABLE taps"] }); // список точек заменяется целиком
    assert.deepEqual(await taps(), ['bar-1:b', 'bar-2:a', 'bar-3:a']);
    db.prepare("UPDATE taps SET at = '2020-01-01'").run();
    const again = await (await post('taps', { ...me, place: 'bar-2', drinks: [a] })).json();
    assert.notEqual(again.taps.find(t => t.place === 'bar-2').at, '2020-01-01', 'сохранили ещё раз: дата свежая');
    db.prepare("UPDATE taps SET at = '2020-01-01'").run();
    const conf = (await (await post('taps', { ...me, confirm: ['bar-1', 'нема'] })).json()).taps;
    assert.equal(conf.length, 3, 'состав не меняется');
    assert.deepEqual(conf.filter(t => t.at !== '2020-01-01').map(t => t.place), ['bar-1'], 'дата обновилась только у подтверждённой');
    await post('taps', { ...me, place: 'bar-2', drinks: [] });
    await post('drink-remove', { ...me, id: b });
    assert.deepEqual(await taps(), ['bar-3:a']);
    for (const bad of [{}, { confirm: [] }, { confirm: 'bar-1' }, { place: 5 }, { place: 'Ж' }, { drink: alien, places: ['bar-1'] }]) assert.equal((await post('taps', { ...me, ...bad })).status, 422, JSON.stringify(bad));
    await post('admin/set', { adminKey: 'boss', client: 'test-drinks', status: 'frozen' });
    assert.equal((await post('taps', { ...me, place: 'bar-1', drinks: [a] })).status, 402);
  } finally { restore(); }
});

test('«П\'ю тут»: без ключа, только напитки карты, одна отметка в день, лимит, владелец чистит лишнее', async () => {
  const { post, get, db, env, restore } = await setup();
  try {
    const cfg = await (await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'Вирій' })).json(), a = cfg.drink.id;
    const b = (await (await post('drink-add', { client: 'test-drinks', key: 'k1', title: 'Читанка' })).json()).drink.id;
    const sip = (body, ip = '1.1.1.1') => handle(new Request('https://w.test/api/sip', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: JSON.stringify({ client: 'test-drinks', ...body }) }), env);
    const list = async () => (await (await get('drinks?client=test-drinks')).json()).sips.map(s => [s.place, s.drink === a ? 'a' : 'b', s.n]).sort();
    assert.equal((await sip({ place: 'bar-1', drink: a })).status, 200); await sip({ place: 'bar-1', drink: a }); await sip({ place: 'bar-1', drink: a }, '2.2.2.2'); await sip({ place: 'bar-1', drink: b });
    assert.deepEqual(await list(), [['bar-1', 'a', 2], ['bar-1', 'b', 1]], 'повтор того же гостя не считается');
    for (const bad of [{}, { place: 'bar-1', drink: 'nope' }, { place: "x'; DROP", drink: a }]) assert.equal((await sip(bad)).status, 422);
    assert.equal((await sip({ client: 'other', place: 'bar-1', drink: a })).status, 404, 'карта без отметок');
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM sips').all()), /1\.1\.1\.1/, 'адрес не храним');
    await post('taps', { client: 'test-drinks', key: 'k1', place: 'bar-1', drinks: [a] }); // пива b тут нет: отметка гостя уходит
    assert.deepEqual(await list(), [['bar-1', 'a', 2]]);
    let last; for (let i = 0; i < 13; i++) last = await sip({ place: `bar-${i + 2}`, drink: a });
    assert.equal(last.status, 422, 'дневной лимит гостя');
    db.prepare("UPDATE sips SET day = '2020-01-01'").run(); assert.deepEqual(await list(), []);
  } finally { restore(); }
});

test('ссылка для бара: меняет только свою точку, новая выключает старую, без ключа владельца не создать, заморожен – нельзя', async () => {
  const { post, get, db, restore } = await setup();
  try {
    const me = { client: 'test-drinks', key: 'k1' }, a = (await (await post('drink-add', { ...me, title: 'Вирій' })).json()).drink.id, b = (await (await post('drink-add', { ...me, title: 'Читанка' })).json()).drink.id;
    const taps = async () => (await (await get('drinks?client=test-drinks')).json()).taps.map(t => `${t.place}:${t.drink === a ? 'a' : 'b'}`).sort();
    await post('taps', { ...me, place: 'bar-2', drinks: [a] });
    assert.equal((await post('bar-link', { client: 'test-drinks', key: 'nope', place: 'bar-1' })).status, 403);
    assert.equal((await post('bar-link', { ...me, place: "x'" })).status, 422);
    const { token } = await (await post('bar-link', { ...me, place: 'bar-1' })).json(), bar = (body, t = token) => post('bar', { client: 'test-drinks', bar: t, ...body });
    assert.match(token, /^[0-9a-f]{24}$/); assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM bar_links').all()), new RegExp(token), 'в базе только хеш');
    assert.equal((await (await bar({})).json()).place, 'bar-1');
    assert.equal((await bar({ place: 'bar-2', drink: b, places: ['bar-2'], drinks: [a, b] })).status, 200); // пробует чужой бар
    assert.deepEqual(await taps(), ['bar-1:a', 'bar-1:b', 'bar-2:a'], 'чужая точка не изменилась');
    for (const act of ['taps', 'drink-remove', 'bar-link', 'stats', 'remove']) assert.equal((await post(act, { client: 'test-drinks', key: token, bar: token, place: 'bar-2', drinks: [], id: a })).status, 403, act);
    assert.equal((await post('bar', { client: 'other', bar: token })).status, 404);
    assert.deepEqual((await (await post('bar-links', me)).json()).places, ['bar-1']);
    const t2 = (await (await post('bar-link', { ...me, place: 'bar-1' })).json()).token;
    assert.equal((await bar({ drinks: [] })).status, 403, 'старая ссылка не работает'); assert.equal((await bar({ drinks: [b] }, t2)).status, 200);
    assert.deepEqual(await taps(), ['bar-1:b', 'bar-2:a']);
    await post('admin/set', { adminKey: 'boss', client: 'test-drinks', status: 'frozen' }); assert.equal((await bar({ drinks: [a] }, t2)).status, 402);
    await post('admin/set', { adminKey: 'boss', client: 'test-drinks', status: 'active' });
    await post('bar-link', { ...me, place: 'bar-1', remove: true }); assert.equal((await bar({}, t2)).status, 403, 'выключена');
  } finally { restore(); }
});
