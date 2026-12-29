// Google API без node-специфики (fetch + WebCrypto): работает и в сборке (Node 22), и в Cloudflare Worker.
//   googleToken: сервисный аккаунт → access token (JWT RS256)
//   Sheets: чтение/дописывание/правка строк таблицы клиента
//   Places API (New): поиск и детали карточки
const TIMEOUT = 15000;
const enc = new TextEncoder();
const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlStr = s => b64url(enc.encode(s));

async function importPem(pem) {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), c => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

export async function googleToken(saJson, scope = 'https://www.googleapis.com/auth/spreadsheets') {
  const sa = typeof saJson === 'string' ? JSON.parse(saJson) : saJson;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64urlStr(JSON.stringify({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await importPem(sa.private_key), enc.encode(unsigned));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google auth: ${j.error_description || j.error || r.status}`);
  return { token: j.access_token, email: sa.client_email };
}

export const sheetIdFromUrl = url => (String(url).match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1] || null;
export const colLetter = i => (i >= 26 ? colLetter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

export const gidFromUrl = url => (String(url).match(/[#&?]gid=(\d+)/) || [])[1] || null;

/** Таблица клиента: первая вкладка (или вкладка gid), заголовок по именам колонок. auth – готовый токен, чтобы не брать второй. */
export async function openSheet(saJson, spreadsheetId, { gid, auth: ready, role = 'Редактор' } = {}) {
  const { token, email } = ready || await googleToken(saJson);
  const auth = { Authorization: `Bearer ${token}` };
  const api = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;
  const call = async (path, opts = {}) => {
    const r = await fetch(api + path, { ...opts, signal: AbortSignal.timeout(TIMEOUT), headers: { ...auth, ...(opts.body && { 'Content-Type': 'application/json' }) } });
    const j = await r.json().catch(() => ({}));
    if (/not supported for this document/i.test(j.error?.message || '')) throw new Error('это файл Excel на Диске, а не Google-таблица: откройте его и выберите «Файл → Сохранить как Google Таблицу»');
    if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? `таблица недоступна для ${email}: дай ему доступ «${role}»` : `Sheets: ${j.error?.message || r.status}`);
    return j;
  };
  const meta = await call('?fields=sheets.properties(sheetId,title)');
  const tab = (meta.sheets.find(x => gid && String(x.properties.sheetId) === String(gid)) || meta.sheets[0]).properties.title;
  const q = `'${tab.replace(/'/g, "''")}'`;
  const range = a1 => encodeURIComponent(`${q}!${a1}`);
  return {
    tab, email, auth: { token, email },
    /** Все ячейки как есть, вместе с шапкой */
    async readRaw() { return (await call(`/values/${range('A1:Z')}`)).values || []; },
    /** { header: ['name',...], rows: [{ row: 2, values: [...] }, ...] } */
    async read() {
      const j = await call(`/values/${range('A1:Z')}`);
      const [head = [], ...rest] = j.values || [];
      return { header: head.map(h => String(h).trim().toLowerCase()), rows: rest.map((values, i) => ({ row: i + 2, values })) };
    },
    async readHeader() {
      const j = await call(`/values/${range('1:1')}`);
      return ((j.values || [[]])[0]).map(h => String(h).trim().toLowerCase());
    },
    /** cells: [{ row, col (0-based), value }] */
    async update(cells) {
      return call('/values:batchUpdate', { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: cells.map(c => ({ range: `${q}!${colLetter(c.col)}${c.row}`, values: [[c.value]] })) }) });
    },
    /** values: массив в порядке колонок. Возвращает номер новой строки. */
    async append(values) { return this.appendRows([values]); },
    /** Несколько строк одним запросом. Возвращает номер первой новой строки. */
    async appendRows(list) {
      const j = await call(`/values/${range('A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', body: JSON.stringify({ values: list }) });
      const m = String(j.updates?.updatedRange || '').match(/![A-Z]+(\d+)/);
      return m ? +m[1] : null;
    },
  };
}

/* ---------- Places API (New) ---------- */
export const PLACE_FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'addressComponents', 'types', 'googleMapsUri', 'websiteUri', 'businessStatus'];

async function places(apiKey, path, { body, fields }) {
  const r = await fetch(`https://places.googleapis.com/v1/${path}`, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': fields.join(',') },
    ...(body && { body: JSON.stringify(body) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Places API HTTP ${r.status}: ${j.error?.message || ''}`.trim());
  return j;
}

/** Text Search. Либо bbox (жёсткая рамка), либо near [lat,lng] (мягкий приоритет рядом). */
export async function placesSearch(apiKey, { query, bbox, near, radius = 500, fields = PLACE_FIELDS, pageSize = 5 }) {
  const body = { textQuery: query, languageCode: 'uk', regionCode: 'UA', pageSize };
  if (bbox) body.locationRestriction = { rectangle: { low: { latitude: bbox[0], longitude: bbox[1] }, high: { latitude: bbox[2], longitude: bbox[3] } } };
  else if (near) body.locationBias = { circle: { center: { latitude: near[0], longitude: near[1] }, radius } };
  return (await places(apiKey, 'places:searchText', { body, fields: fields.map(f => `places.${f}`) })).places || [];
}

export async function placeDetails(apiKey, id, fields = PLACE_FIELDS) {
  return places(apiKey, `places/${encodeURIComponent(id)}?languageCode=uk&regionCode=UA`, { fields });
}
