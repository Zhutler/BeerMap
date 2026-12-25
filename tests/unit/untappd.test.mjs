// «Що тут ллють» с Untappd: разбор отметок, привязка бара к нашей точке, только свежее и без людей.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCheckins, parseVenue, matchPlace, toTaps, toFound, parseVenueCard, worthAsking } from '../../build/untappd.mjs';

const item = (n, beer, venue, date) => `<div class="item " id="checkin_${n}" data-checkin-id="${n}"><div class="avatar"><a href="/user/ivan"><img alt="Ivan"></a></div>
 <p class="text" data-x="1"><a href="/user/ivan" class="user">Ivan</a>  is drinking ${beer.an ? 'an' : 'a'} <a href="${beer.u}">${beer.t}</a> by <a  href="/Hog">Hog</a>${venue ? ` at <a href="${venue.u}">${venue.t}</a>` : ''}</p>
 <a href="/user/ivan/checkin/${n}" class="time">${date} 21:30:00 +0000</a></div>`;
const PIMP = { u: '/b/hog-pimp/1', t: 'P.I.M.P' }, CAT = { u: '/b/hog-cat/2', t: 'J&oacute;l & Кіт'.replace('&oacute;', '&#243;'), an: true };
const BAR = { u: '/v/bar/10', t: 'Човен' };

test('отметки: напиток, место и день по Киеву, без имён; без места пропускаем', () => {
  const r = parseCheckins(`<div id="main-stream">${item(1, PIMP, BAR, 'Wed, 23 Dec 2026')}${item(2, CAT, null, 'Wed, 23 Dec 2026')}${item(3, CAT, BAR, 'Tue, 22 Dec 2026')}</div>`);
  assert.deepEqual(r[0], { beer: '/b/hog-pimp/1', title: 'P.I.M.P', venue: '/v/bar/10', venueName: 'Човен', at: '2026-12-23' });
  assert.equal(r.length, 2); assert.equal(r[1].title, 'Jól & Кіт'); assert.doesNotMatch(JSON.stringify(r), /ivan/i);
  assert.deepEqual(parseCheckins('<html>Just a moment…</html>'), []);
});
test('координаты бара со страницы', () => {
  assert.deepEqual(parseVenue('(<a href="https://www.google.com/maps?near=50.4534988,30.5198174&q=X">Map</a>)'), [50.4534988, 30.5198174]);
  assert.equal(parseVenue('<p class="address">NC</p>'), null);
});
test('бар → наша точка: похожее название рядом или та же дверь, соседа не берём', () => {
  const P = [{ id: 'a', name: 'У Хмільного Кабана', c: [46.4803, 30.7334] }, { id: 'b', name: 'У Хмільного Кабана на Грецькій', c: [46.4837, 30.735] }, { id: 'c', name: 'Гонір', c: [48.9276, 24.7239] }];
  assert.equal(matchPlace(P, 'У Хмільного Кабана 2', [46.4838, 30.7351]).id, 'b', 'тёзка, но ближе вторая');
  assert.equal(matchPlace(P, 'Honir Taproom', [48.92765, 24.72395]).id, 'c', 'другое написание, та же дверь');
  assert.equal(matchPlace(P, 'Піцерія Олі', [48.9285, 24.7245]), null, 'сосед через сто метров');
  assert.equal(matchPlace(P, 'Гонір', [50.45, 30.52]), null, 'тёзка в другом городе');
  // из жизни: на углу двух улиц, метка на Untappd в 37 м
  assert.equal(matchPlace([{ id: 'luk', name: 'ЛУК ім. Св. Христофора', c: [49.83833, 24.0356] }], 'Lviv Craft Beer University of St. Christopher', [49.838, 24.0356])?.id, 'luk', 'угловой дом, другое название');
});
test('только три недели, одна отметка на напиток с последней датой, названия по словарю', () => {
  const places = [{ id: 'choven', name: 'Човен', c: [49.8434, 24.0332] }], venues = { '/v/bar/10': [49.8434, 24.0333], '/v/home/1': null };
  const c = (title, at, venue = '/v/bar/10', venueName = 'Човен') => ({ beer: 'x', title, venue, venueName, at });
  assert.deepEqual(toTaps([c('A', '2026-12-10'), c('A', '2026-12-23'), c('Old', '2026-11-30'), c('NOWATER Peach', '2026-12-20'), c('A', '2026-12-23', '/v/home/1', 'Untappd at Home')], { places, venues, names: { 'NOWATER Peach': 'NOWATER Персик' }, today: '2026-12-24' }),
    [{ place: 'choven', title: 'A', at: '2026-12-23' }, { place: 'choven', title: 'NOWATER Персик', at: '2026-12-20' }]);
});

test('карточка заведения: тип и адрес', () => {
  const page = (kind, addr) => `<h1>Човен</h1><h2>${kind}</h2><p class="address">${addr} (<a href="https://www.google.com/maps?near=49.84,24.03">Map</a>)</p>`;
  assert.deepEqual(parseVenueCard(page('Beer Bar, Pub', "33 Virmens'ka St L&#39;viv, Львівська обл.")), { kind: 'Beer Bar, Pub', address: "33 Virmens'ka St L'viv, Львівська обл." });
  assert.deepEqual(parseVenueCard('<html></html>'), { kind: '', address: '' });
});
test('предлагаем только места, где пиво правда продают', () => {
  const ua = 'Київ, м. Київ', ask = (kind, days = 1, address = ua) => worthAsking({ kind, address }, days);
  for (const k of ['Beer Bar, Pub', 'Gastropub, Pub', 'Bar', 'Beer Store', 'Liquor Store', 'Wine Shop', 'Pub, Sports Bar']) assert.ok(ask(k), k);
  for (const k of ['Home (private)', 'Funeral Home', 'Opera House', 'Church', 'Park', 'Dance Studio', 'Juice Bar', 'Salad Bar', 'Coffee Shop', '']) assert.ok(!ask(k, 5), k);
  assert.ok(!ask('Restaurant')); assert.ok(ask('Restaurant', 2), 'ресторан: в два разных дня');
  assert.ok(!ask('Beer Bar', 3, 'Warszawa, Województwo mazowieckie'), 'за границей не предлагаем');
});
test('новые места: свежие, не на карте, без повторов, сначала частые', () => {
  const places = [{ id: 'choven', name: 'Човен', c: [49.8434, 24.0332] }], c = (title, at, venue, venueName) => ({ beer: 'x', title, venue, venueName, at });
  const venues = { '/v/choven/1': [49.8434, 24.0333], '/v/pub/2': [50.44, 30.51], '/v/old/3': [50.45, 30.52], '/v/one/4': [50.46, 30.53], '/v/home/5': null };
  const bar = { kind: 'Pub', address: 'Київ, м. Київ' }, cards = Object.fromEntries(Object.keys(venues).map(v => [v, bar]));
  const r = toFound([c('A', '2026-12-23', '/v/choven/1', 'Човен'), c('A', '2026-12-20', '/v/pub/2', 'ProRock Pub'), c('B', '2026-11-20', '/v/pub/2', 'ProRock Pub'), c('A', '2026-10-01', '/v/old/3', 'Old'), c('A', '2026-12-24', '/v/one/4', 'One'), c('A', '2026-12-24', '/v/home/5', 'Home')], { places, venues, cards, names: { B: 'Б' }, today: '2026-12-25' });
  assert.deepEqual(r, [{ venue: '/v/pub/2', name: 'ProRock Pub', address: 'Київ, м. Київ', c: [50.44, 30.51], at: '2026-12-20', beers: ['A', 'Б'], n: 2 }, { venue: '/v/one/4', name: 'One', address: 'Київ, м. Київ', c: [50.46, 30.53], at: '2026-12-24', beers: ['A'], n: 1 }]);
});
