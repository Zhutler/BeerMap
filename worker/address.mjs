// «Додати за адресою»: магазин, якого немає в Google Maps. Рядок таблиці без place_id, з координатами будинку.
import { normText } from '../build/geocode/match.mjs';

const str = (v, n) => String(v ?? '').trim().slice(0, n);

// Результат пошуку Google за адресою → підходить, лише якщо це конкретний будинок (є вулиця і номер)
export function addressFromPlace(pl, name) {
  if (!pl || !pl.street || !pl.house || pl.house === 'б/н' || !Number.isFinite(pl.lat) || !Number.isFinite(pl.lng)) return null;
  return { name: str(name, 80), type: 'shop', city: pl.city || '', street: pl.street, house: pl.house,
    address: [pl.street, pl.house, pl.city].filter(Boolean).join(', '), lat: pl.lat, lng: pl.lng, country: pl.country || '' };
}

// Тіло /api/add з address → рядок таблиці (або помилка)
export function addressRow(a, type) {
  const row = { name: str(a?.name, 80), type: type === 'bar' ? 'bar' : 'shop', city: str(a?.city, 60), street: str(a?.street, 100),
    house: str(a?.house, 20), lat: +a?.lat, lng: +a?.lng, active: 'так' };
  if (!row.name || !row.city || !row.street || !row.house) return { error: 'Не вистачає назви або адреси.' };
  if (!(Math.abs(row.lat) <= 90 && Math.abs(row.lng) <= 180) || (!row.lat && !row.lng)) return { error: 'Немає координат адреси.' };
  return { row };
}

// Та сама адреса вже є серед рядків таблиці (місто + вулиця + будинок)
export const sameAddress = (a, b) => ['city', 'street', 'house'].every(k => normText(String(a[k] || '')) === normText(String(b[k] || '')));
