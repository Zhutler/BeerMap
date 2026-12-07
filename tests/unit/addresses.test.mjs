// «б/н» в таблице, а карточка Google найдена: улица и номер дома из карточки (баг из жизни: демо Гоніра,
// у Father's, Edison Pub и других «б/н», хотя кнопка маршрута ведёт в карточку с точным адресом).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillAddresses } from '../../build/places.mjs';
import { addressFromPlace } from '../../build/gmaps-link.mjs';

const card = (route, num) => ({ id: 'x', addressComponents: [
  ...(route ? [{ longText: route, types: ['route'] }] : []),
  ...(num ? [{ longText: num, types: ['street_number'] }] : []),
  { longText: 'Рівне', types: ['locality'] }] });

test('адрес из карточки: «Степана Бандери вулиця» → «вулиця Степана Бандери», номер без «будинок»', () => {
  assert.deepEqual(addressFromPlace(card('вулиця Степана Бандери', '24А')), { street: 'вулиця Степана Бандери', house: '24А' });
  assert.deepEqual(addressFromPlace(card('Валова вул.', 'будинок 23')), { street: 'вулиця Валова', house: '23' });
  assert.equal(addressFromPlace(card('вулиця Наукова', '')), null, 'нет номера: адрес не трогаем');
});

test('«б/н» → номер из карточки; второй раз из кеша; без номера в карточке остаётся «б/н»; с номером не трогаем', async () => {
  const cards = { A: card('вулиця Степана Бандери', '24А'), B: card('вулиця Наукова', ''), C: card('вулиця Інша', '99') };
  let calls = 0;
  const details = async (_k, id) => { calls++; return cards[id]; };
  const places = () => [
    { row: 2, name: "Father's", street: 'вулиця Степана Бандери', house: 'б/н', placeId: 'A' },
    { row: 3, name: 'Паб Бекон', street: 'вулиця Наукова', house: 'б/н', placeId: 'B' },
    { row: 4, name: 'Тапрум', street: 'вулиця Деповська', house: '15', placeId: 'C' }, // номер есть: не трогаем
    { row: 5, name: 'Без карточки', street: 'вулиця Х', house: 'б/н' },
  ];
  const cache = {};
  const env = { GOOGLE_PLACES_API_KEY: 'k' };
  const p1 = places();
  const r = await fillAddresses({ client: { sheetCsvUrl: '' }, places: p1, cache, env, details });
  assert.deepEqual(r.filled.map(x => [x.p.name, x.street, x.house]), [["Father's", 'вулиця Степана Бандери', '24А']]);
  assert.equal(p1[0].house, '24А');
  assert.equal(p1[1].house, 'б/н');
  assert.equal(p1[2].street, 'вулиця Деповська');
  assert.equal(calls, 2, 'спрашиваем только строки с «б/н» и карточкой');
  // следующая сборка (и офлайн без ключа): из кеша, Google не дёргаем
  const p2 = places();
  await fillAddresses({ client: { sheetCsvUrl: '' }, places: p2, cache, env: {}, details });
  assert.equal(p2[0].house, '24А');
  assert.equal(calls, 2);
});
