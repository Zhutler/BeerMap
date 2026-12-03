// Свой домен: DNS-записи и привязка домена через Cloudflare API (fetch подменён).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureCname, ensurePagesDomain, zoneId } from '../../build/cloudflare.mjs';

function mock(records = [], { zones = [{ id: 'Z' }], status = 200 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    url = String(url); calls.push({ url, method: o.method || 'GET', body: o.body && JSON.parse(o.body) });
    const ok = result => new Response(JSON.stringify({ success: true, result }), { status: 200 });
    if (status !== 200) return new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), { status });
    if (url.includes('/zones?name=')) return ok(zones);
    if (url.includes('/dns_records?name=')) return ok(records);
    if (url.includes('/dns_records')) return ok({});
    if (url.endsWith('/domains') && (o.method || 'GET') === 'GET') return ok([]);
    if (url.endsWith('/domains')) return ok({ name: 'dekupyty.com', status: 'pending' });
    throw new Error('unexpected ' + url);
  };
  return calls;
}
const real = globalThis.fetch;
process.env.CLOUDFLARE_ACCOUNT_ID = 'A'; process.env.CLOUDFLARE_API_TOKEN = 't';

test('CNAME: создаёт, не трогает правильную, исправляет чужую', async () => {
  try {
    let calls = mock([]);
    assert.equal(await ensureCname('Z', '@', 'dekupyty.pages.dev'), 'создана');
    assert.deepEqual(calls.at(-1).body, { type: 'CNAME', name: 'dekupyty.com', content: 'dekupyty.pages.dev', proxied: true, comment: 'BeerMap' });
    calls = mock([{ id: 'r1', type: 'CNAME', content: 'dekupyty.pages.dev' }]);
    assert.equal(await ensureCname('Z', '@', 'dekupyty.pages.dev'), 'есть');
    assert.equal(calls.length, 1);
    calls = mock([{ id: 'r2', type: 'A', content: '1.2.3.4' }]); // парковка регистратора
    assert.equal(await ensureCname('Z', '@', 'dekupyty.pages.dev'), 'обновлена');
    assert.equal(calls.at(-1).method, 'PATCH');
  } finally { globalThis.fetch = real; }
});

test('домен Pages: DNS + привязка в проекте', async () => {
  try {
    const calls = mock([]);
    assert.match(await ensurePagesDomain('dekupyty', 'dekupyty.com'), /DNS создана, статус pending/);
    assert.ok(calls.some(c => c.url.endsWith('/accounts/A/pages/projects/dekupyty/domains') && c.method === 'POST'));
  } finally { globalThis.fetch = real; }
});

test('нет прав на зону: понятная подсказка, что добавить токену', async () => {
  try {
    mock([], { status: 403 });
    await assert.rejects(zoneId(), /DNS: Edit и Workers Routes: Edit/);
  } finally { globalThis.fetch = real; }
});
