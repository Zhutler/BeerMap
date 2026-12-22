import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePhone } from '../../build/phone.mjs';
import { readFileSync } from 'node:fs';
import { parseSheet, parseNumber, parseInstagram, parseActive } from '../../build/sheet.mjs';

const HEAD = 'name,type,city,street,house,old_street,instagram,gmaps_url,place_id,lat,lng,note,active\n';

test('фикстура «Нізащо Мила» разбирается без ошибок', () => {
  const { places, errors } = parseSheet(readFileSync(new URL('../fixtures/nizashcho-myla.csv', import.meta.url), 'utf8'));
  assert.deepEqual(errors, []);
  assert.equal(places.length, 17);
  const budu = places[1];
  assert.equal(budu.lat, 46.472463);
  assert.equal(budu.lng, 30.7105);
  assert.equal(budu.oldStreet, 'вулиця Середня');
  assert.equal(places.filter(p => p.type === 'bar').length, 2);
});

test('числа с запятой и точкой', () => {
  assert.equal(parseNumber('46,4724'), 46.4724);
  assert.equal(parseNumber(' 30.71 '), 30.71);
  assert.equal(parseNumber(''), null);
  assert.ok(Number.isNaN(parseNumber('abc')));
});

test('instagram: ссылка, @ник, ник', () => {
  assert.equal(parseInstagram('https://www.instagram.com/budupivo/?hl=uk'), 'budupivo');
  assert.equal(parseInstagram('@budupivo'), 'budupivo');
  assert.equal(parseInstagram('budupivo'), 'budupivo');
});

test('active: только явное «нет» выключает', () => {
  for (const v of ['FALSE', 'false', 'ні', '0', 'no']) assert.equal(parseActive(v), false, v);
  for (const v of ['TRUE', '', 'так', '1']) assert.equal(parseActive(v), true, v);
});

test('ошибки в строках с номером строки таблицы', () => {
  const csv = HEAD
    + 'A,wine,Одеса,вулиця X,1,,,,,,,,\n'
    + ',shop,Одеса,вулиця X,2,,,,,,,,\n'
    + 'B,shop,Одеса,вулиця X,3,,,,,46.4,,,\n'
    + 'C,бар,Одеса,вулиця X,4,,,,,,,,\n'
    + 'C,bar,Одеса,вулиця X,4,,,,,,,,\n';
  const { places, errors } = parseSheet(csv);
  assert.deepEqual(errors.map(e => e.row), [2, 3, 4, 6]);
  assert.match(errors[0].msg, /type «wine»/);
  assert.match(errors[2].msg, /только одно из lat\/lng/);
  assert.match(errors[3].msg, /дубль строки 5/);
  assert.equal(places.find(p => p.name === 'C').type, 'bar');
});

test('выключенные строки не валидируются и не мешают', () => {
  const csv = HEAD + 'A,,Одеса,,,,,,,,,,FALSE\nB,shop,Одеса,вулиця X,1,,,,,,,,\n';
  const { places, errors } = parseSheet(csv);
  assert.deepEqual(errors, []);
  assert.deepEqual(places.map(p => p.name), ['B']);
});

test('нет обязательных колонок', () => {
  const { errors } = parseSheet('name,city\nA,Одеса\n');
  assert.match(errors[0].msg, /нет колонок: type, street, house/);
});

test('пустые строки с одним только active пропускаются; «так/ні» понимаются', () => {
  const csv = HEAD + 'A,shop,Одеса,вулиця X,1,,,,,,,,так\nB,bar,Одеса,вулиця Y,2,,,,,,,,ні\n,,,,,,,,,,,,FALSE\n,,,,,,,,,,,,\n';
  const { places, errors } = parseSheet(csv);
  assert.deepEqual(errors, []);
  assert.deepEqual(places.map(p => [p.name, p.active]), [['A', true], ['B', false]]);
});

test('телефон: форматы, как пишут люди и как портит таблица; опечатка не роняет карту', () => {
  for (const v of ['095-780-63-55', '+38 (095) 780 63 55', '380957806355', '957806355', '095 780 63 55']) assert.equal(parsePhone(v), '+380957806355', v);
  assert.equal(parsePhone('+48 512 345 678'), '+48512345678');
  assert.equal(parsePhone(''), ''); assert.equal(parsePhone('095-780'), null); assert.equal(parsePhone('javascript:alert(1)'), null);
  const csv = 'name,type,city,street,house,phone\nА,shop,Київ,вулиця Перша,1,0957806355\nБ,shop,Київ,вулиця Перша,2,не вказано\nВ,shop,Київ,вулиця Перша,3,';
  const { places, errors } = parseSheet(csv);
  assert.deepEqual(errors, []); assert.deepEqual(places.map(p => p.phone), ['+380957806355', '', '']);
});
