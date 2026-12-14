import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressFromPlace, addressRow, sameAddress } from '../../worker/address.mjs';

test('адреса без номера будинку (вулиця, місто) не підходить', () => {
  assert.equal(addressFromPlace({ city: 'Харків', street: 'вулиця Сумська', house: '', lat: 50, lng: 36 }, 'Дім Пива'), null);
  assert.equal(addressFromPlace({ city: 'Харків', street: '', house: '', lat: 50, lng: 36 }, 'Дім Пива'), null);
});

test('будинок знайдено: назва власника, адреса й координати з Google', () => {
  const r = addressFromPlace({ name: 'вулиця Кримська, 6', city: 'Харків', street: 'вулиця Кримська', house: '6', lat: 50.0143, lng: 36.2342, country: 'UA' }, ' Дім Пива ');
  assert.deepEqual(r, { name: 'Дім Пива', type: 'shop', city: 'Харків', street: 'вулиця Кримська', house: '6', address: 'вулиця Кримська, 6, Харків', lat: 50.0143, lng: 36.2342, country: 'UA' });
});

test('рядок таблиці: без place_id, з координатами; погані дані – помилка', () => {
  const { row } = addressRow({ name: 'Дім Пива', city: 'Харків', street: 'вулиця Кримська', house: '6', lat: '50.0143', lng: 36.2342 }, 'bar');
  assert.deepEqual(row, { name: 'Дім Пива', type: 'bar', city: 'Харків', street: 'вулиця Кримська', house: '6', lat: 50.0143, lng: 36.2342, active: 'так' });
  assert.ok(addressRow({ name: 'X', city: 'Харків', street: 'вулиця Кримська', house: '', lat: 50, lng: 36 }).error);
  assert.ok(addressRow({ name: 'X', city: 'Харків', street: 'вулиця Кримська', house: '6' }).error);
});

test('дубль адреси не залежить від регістру і пробілів', () => {
  assert.ok(sameAddress({ city: 'Харків', street: 'вулиця Кримська', house: '6' }, { city: 'харків', street: 'Вулиця  Кримська', house: '6' }));
  assert.ok(!sameAddress({ city: 'Харків', street: 'вулиця Кримська', house: '6' }, { city: 'Харків', street: 'вулиця Кримська', house: '8' }));
});
