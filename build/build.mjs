// Сборка карт.
//   node build/build.mjs                    все клиенты
//   node build/build.mjs nizashcho-myla     один клиент
// Опции:
//   --offline          без сети: только ручные координаты и кеш
//   --csv <file>       взять таблицу из файла (только для одного клиента)
//   --cache <file>     другой файл кеша (по умолчанию data/geocache.json)
//   --out <dir>        папка результата (по умолчанию dist)
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { listClients, loadClient } from './config.mjs';
import { fetchCsv, parseSheet } from './sheet.mjs';
import { providersFromEnv } from './geocode/providers.mjs';
import { resolveCities, locateAll, failureReport } from './geocode/chain.mjs';
import { cacheKey } from './geocode/match.mjs';
import { buildMask } from './mask.mjs';
import { renderClient, toClientPlace } from './render.mjs';
import { fillPlaceIds, fillAddresses, placeUrl } from './places.mjs';
import { fillHours } from './hours.mjs';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = name => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const offline = flag('--offline');
const csvFile = opt('--csv');
const cachePath = opt('--cache') || 'data/geocache.json';
const citiesPath = opt('--cities') || 'data/cities.json';
const outRoot = opt('--out') || 'dist';
const placeIdsPath = opt('--placeids') || 'data/placeids.json';
const hoursPath = opt('--hours') || 'data/hours.json';
let ids = args.length ? args : listClients();
// Заморожены (не продлили $10/міс, worker/billing.mjs): общая сборка их пропускает, на сайте остаётся последняя версия
if (!args.length && !offline && process.env.BEERMAP_EDIT_API) {
  try {
    const { frozen = [] } = await (await fetch(`${process.env.BEERMAP_EDIT_API}/api/frozen`, { signal: AbortSignal.timeout(15000) })).json();
    if (frozen.length) { console.log(`Заморожены, пропускаем: ${frozen.join(', ')}`); ids = ids.filter(id => !frozen.includes(id)); }
  } catch (e) { console.warn(`Список замороженных недоступен (${e.message}): собираем всех`); }
}
if (csvFile && ids.length !== 1) { console.error('--csv работает только с одним клиентом'); process.exit(2); }

const readJson = p => JSON.parse(readFileSync(p, 'utf8'));
const sortKeys = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
const cache = readJson(cachePath);
const cities = readJson(citiesPath);
const placeIds = existsSync(placeIdsPath) ? readJson(placeIdsPath) : {};
const hoursCache = existsSync(hoursPath) ? readJson(hoursPath) : {};
const save = () => {
  if (!offline) writeFileSync(placeIdsPath, JSON.stringify(sortKeys(placeIds), null, 1) + '\n');
  if (!offline) writeFileSync(hoursPath, JSON.stringify(sortKeys(hoursCache)) + '\n');
  writeFileSync(cachePath, JSON.stringify(sortKeys(cache), null, 1) + '\n');
  writeFileSync(citiesPath, JSON.stringify(sortKeys(cities), null, 2) + '\n');
};
const summary = md => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n\n'); };

const providers = offline ? [] : providersFromEnv();
if (!offline) console.log(`Геокодеры: ${providers.map(p => p.name).join(' → ')}`);
if (!offline) console.log(process.env.GOOGLE_PLACES_API_KEY ? `Карточки Google: Places API${process.env.GOOGLE_SERVICE_ACCOUNT_JSON ? ' + запись в таблицу' : ' (без записи в таблицу: нет GOOGLE_SERVICE_ACCOUNT_JSON)'}` : 'Карточки Google: нет GOOGLE_PLACES_API_KEY, новые place_id не ищем');

const result = { ok: [], failed: [] };
const usedKeys = new Set();
let allSheetsRead = true;

for (const id of ids) {
  console.log(`\n=== ${id} ===`);
  try {
    const client = loadClient(id);
    const text = csvFile ? readFileSync(csvFile, 'utf8') : await fetchCsv(client.sheetCsvUrl);
    const { places: all, errors: sheetErrors } = parseSheet(text);
    all.forEach(p => usedKeys.add(cacheKey(p))); // включая выключенные: их кеш не чистим
    const places = all.filter(p => p.active);
    console.log(`Таблица: ${all.length} строк, активных ${places.length}`);

    const country = client.countries[0];
    const cityFailures = await resolveCities(places, { cities, country, providers, offline });
    const { located, failures } = await locateAll(places, { cities, cache, providers, country, offline, log: console.log });
    save(); // найденное сохраняем, даже если что-то не нашлось

    if (sheetErrors.length || cityFailures.length || failures.length) {
      const md = failureReport(id, { sheetErrors, cityFailures, failures });
      console.error('\n' + md);
      summary(md);
      result.failed.push(id);
      continue;
    }

    // Карточки Google для кнопки маршрута: ищем place_id для новых точек и пишем его в таблицу
    const pr = await fillPlaceIds({ client, places, located, cities, cache: placeIds, env: offline ? {} : process.env, log: console.log });
    save();
    if (pr.notFound.length || pr.errors.length) {
      const md = [`### ⚠️ ${id}: карточки Google`, '',
        ...pr.notFound.map(x => `- строка ${x.p.row}, ${x.p.name}: карточка не принята (${x.reasons.join('; ')}). Кнопка маршрута откроет поиск «название + адрес». ` +
          (x.candidates?.length ? `Кандидаты: ${x.candidates.map(c => `[${c.name}${c.distanceM != null ? `, ${c.distanceM} м` : ''}](${placeUrl(c.id)}) \`${c.id}\``).join(', ')}. Если это оно, впиши id в колонку place_id.` : 'Можно вписать gmaps_url вручную.')),
        ...pr.errors.map(e => `- ошибка: ${e}`)].join('\n');
      console.warn(md); summary(md);
    }

    // «б/н» в таблице, а карточка Google найдена: номер дома из карточки (на карту и в таблицу)
    const ad = await fillAddresses({ client, places, cache: placeIds, env: offline ? {} : process.env, log: console.log });
    save();
    if (ad.filled.length) summary([`### 🏠 ${id}: номера домов из карточек Google`, '', ...ad.filled.map(x => `- строка ${x.p.row}, ${x.p.name}: ${x.from} → ${x.street}, ${x.house}`)].join('\n'));
    if (ad.errors.length) console.warn(`Адреса из карточек, ошибки: ${ad.errors.slice(0, 3).join('; ')}`);

    // Часы работы из карточек Google («Відкрито зараз»); без ключа или офлайн: только кеш
    const hr = await fillHours({ places, cache: hoursCache, env: offline ? {} : process.env, log: console.log });
    if (hr.errors.length) console.warn(`Часы работы, ошибки: ${hr.errors.slice(0, 3).join('; ')}`);
    save();
    const clientPlaces = places.map(p => toClientPlace(p, located.get(p)));
    const mask = buildMask(client.countries);
    const outDir = join(outRoot, id);
    renderClient({ client, places: clientPlaces, cities, mask, outDir });
    const bySource = {};
    for (const v of located.values()) { const s = v.source.split(':')[0]; bySource[s] = (bySource[s] || 0) + 1; }
    console.log(`Готово: ${outDir} (${clientPlaces.length} точек; ${Object.entries(bySource).map(([k, v]) => `${k}: ${v}`).join(', ')})`);
    summary(`### ✅ ${id}: ${clientPlaces.length} точек`);
    result.ok.push(id);
  } catch (e) {
    allSheetsRead = false;
    console.error(`✗ ${id}: ${e.message}`);
    summary(`### ❌ ${id}\n\n${e.message}`);
    result.failed.push(id);
  }
}

// Чистим кеш от адресов, которых нет ни в одной таблице (только если прочитали все таблицы)
if (!args.length && !csvFile && allSheetsRead && !offline) {
  let removed = 0;
  for (const k of Object.keys(cache)) if (!usedKeys.has(k)) { delete cache[k]; removed++; }
  if (removed) console.log(`\nКеш: удалено ${removed} неиспользуемых адресов`);
}
save();

mkdirSync(outRoot, { recursive: true });
writeFileSync(join(outRoot, 'build-result.json'), JSON.stringify(result, null, 2));
console.log(`\nСобрано: ${result.ok.join(', ') || '-'}${result.failed.length ? `; с ошибками: ${result.failed.join(', ')}` : ''}`);
process.exit(result.failed.length ? 1 : 0);
