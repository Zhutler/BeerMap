// Часы работы из карточек Google → интервалы недели; кеш на 7 дней.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
