// Живая проверка разбора ссылок Google Maps (из CI, где Google открыт).
//   GOOGLE_PLACES_API_KEY=... node build/check-link.mjs <ссылка> [...]
import { resolveLink, expandUrl } from './gmaps-link.mjs';

const apiKey = process.env.GOOGLE_PLACES_API_KEY;
if (!apiKey) { console.log('нет GOOGLE_PLACES_API_KEY, пропуск'); process.exit(0); }
let bad = 0;
for (const url of process.argv.slice(2)) {
  try {
    console.log(`  ${url} → ${await expandUrl(url).catch(e => `ошибка: ${e.message}`)}`);
    const r = await resolveLink(url, { apiKey });
    if (r.place) console.log(`✓ ${url} → ${r.place.name}; ${r.place.city}, ${r.place.street} ${r.place.house}; ${r.place.lat},${r.place.lng}; тип ${r.place.type}`);
    else if (r.candidates) console.log(`~ ${url} → несколько: ${r.candidates.map(c => `${c.name} (${c.address})`).join(' | ')}`);
    else { console.log(`✗ ${url}: ${r.error}`); bad++; }
  } catch (e) { console.log(`✗ ${url}: ${e.message}`); bad++; }
}
process.exit(bad ? 1 : 0);
