// Часы работы из карточек Google → интервалы недели; кеш на 7 дней.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHours } from '../../build/schedule.mjs';
import { parseSheet } from '../../build/sheet.mjs';
import { periodsToIntervals, fillHours, WEEK } from '../../build/hours.mjs';

test('periods Google → минуты недели: обычный день, через полночь, через ночь с субботы на неделю, круглосуточно', () => {
  assert.deepEqual(periodsToIntervals([{ open: { day: 1, hour: 12, minute: 0 }, close: { day: 1, hour: 23, minute: 0 } }]), [[1 * 1440 + 720, 1 * 1440 + 1380]]);
  assert.deepEqual(periodsToIntervals([{ open: { day: 5, hour: 18 }, close: { day: 6, hour: 2 } }]), [[5 * 1440 + 1080, 6 * 1440 + 120]]);
  assert.deepEqual(periodsToIntervals([{ open: { day: 6, hour: 20 }, close: { day: 0, hour: 3 } }]), [[6 * 1440 + 1200, WEEK + 180]]);
  assert.deepEqual(periodsToIntervals([{ open: { day: 0, hour: 0 } }]), [[0, WEEK]]);
  assert.deepEqual(periodsToIntervals(undefined), []);
});

test('fillHours: берёт из Google, кладёт в кеш, свежий кеш не перезапрашивает, «тимчасово зачинено»', async () => {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async url => { calls.push(String(url)); return new Response(JSON.stringify({ businessStatus: 'CLOSED_TEMPORARILY', regularOpeningHours: { periods: [{ open: { day: 1, hour: 10 }, close: { day: 1, hour: 20 } }] } })); };
  try {
    const cache = {};
    const places = [{ name: 'A', placeId: 'P1' }, { name: 'B' }];
    await fillHours({ places, cache, env: { GOOGLE_PLACES_API_KEY: 'k' } });
    assert.deepEqual(places[0].hours, [[2040, 2640]]);
    assert.equal(places[0].status, 'temp');
    assert.equal(places[1].hours, undefined);
    assert.equal(calls.length, 1);
    const again = [{ name: 'A', placeId: 'P1' }];
    await fillHours({ places: again, cache, env: { GOOGLE_PLACES_API_KEY: 'k' } });
    assert.equal(calls.length, 1); // из кеша
    assert.deepEqual(again[0].hours, [[2040, 2640]]);
    cache.P1.at = '2020-01-01'; // устарел: обновляем
    await fillHours({ places: again, cache, env: { GOOGLE_PLACES_API_KEY: 'k' } });
    assert.equal(calls.length, 2);
  } finally { globalThis.fetch = real; }
});

test('часы от владельца: каждый день, по дням, выходной, перерыв, через полночь, круглосуточно, опечатки', () => {
  const d = (day, a, b) => [day * 1440 + a * 60, day * 1440 + b * 60];
  assert.deepEqual(parseHours('10:00–23:00'), [0, 1, 2, 3, 4, 5, 6].map(x => d(x, 10, 23)));
  assert.deepEqual(parseHours('Пн-Пт 10-22; Сб, Нд 11-23'), [d(0, 11, 23), ...[1, 2, 3, 4, 5].map(x => d(x, 10, 22)), d(6, 11, 23)]);
  assert.deepEqual(parseHours('щодня 10-22; нд вихідний'), [1, 2, 3, 4, 5, 6].map(x => d(x, 10, 22)));
  assert.deepEqual(parseHours('пн 10-14, 15-20'), [d(1, 10, 14), d(1, 15, 20)]);
  assert.deepEqual(parseHours('сб 18:00-02:00'), [d(6, 18, 26)]);
  assert.deepEqual(parseHours('пт-пн 10-20').length, 4);
  assert.deepEqual(parseHours('цілодобово'), [[0, WEEK]]);
  assert.deepEqual(parseHours('щодня 00:00–00:00'), [[0, WEEK]]);
  assert.deepEqual(parseHours(' '), []);
  for (const bad of ['десь з 10', '10:00', '25-26', '10:70-12', 'пн 10-10', 'нд вихідний', '10-20-30']) assert.equal(parseHours(bad), null, bad);
});

test('часы от владельца главнее Google (и «тимчасово зачинено»); опечатка в таблице не ломает сборку', async () => {
  const { places, errors } = parseSheet('name,type,city,street,house,place_id,hours\nА,shop,Київ,вулиця Перша,1,P1,10-20\nБ,shop,Київ,вулиця Перша,2,P1,вранці\nВ,shop,Київ,вулиця Перша,3,,9-21');
  assert.deepEqual(errors, []);
  await fillHours({ places, cache: { P1: { at: '2099-01-01', h: [[600, 660]], st: 'temp' } }, env: {} });
  assert.equal(places[0].hours.length, 7); assert.equal(places[0].status, undefined);
  assert.deepEqual(places[1].hours, [[600, 660]]); assert.equal(places[1].status, 'temp');
  assert.equal(places[2].hours.length, 7);
});
