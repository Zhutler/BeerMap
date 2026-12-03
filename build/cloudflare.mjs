// Cloudflare API для сборки: свой домен для сайта (Pages) и воркера.
// Нужны CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID. Права на домен (зону): DNS Edit, Workers Routes Edit.
export const DOMAIN = 'dekupyty.com';
export const SITE_PROJECT = 'dekupyty';
export const EDIT_HOST = `edit.${DOMAIN}`;

const API = 'https://api.cloudflare.com/client/v4';
const env = () => ({ token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID });

export async function cf(path, { method = 'GET', body } = {}) {
  const { token } = env();
  const r = await fetch(API + path, {
    method, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) {
    const msg = (j.errors || []).map(e => `${e.code}: ${e.message}`).join('; ') || `HTTP ${r.status}`;
    const err = new Error(`${method} ${path}: ${msg}`); err.status = r.status; err.codes = (j.errors || []).map(e => e.code);
    throw err;
  }
  return j.result;
}

const noAccess = e => e.status === 403 || e.status === 401 || e.codes?.some(c => [10000, 9109, 7003].includes(c));
export const permissionHint = `у токена CLOUDFLARE_API_TOKEN нет прав на зону ${DOMAIN}: добавить политику Zone → ${DOMAIN} → DNS: Edit и Workers Routes: Edit`;

export async function zoneId() {
  try {
    const z = await cf(`/zones?name=${DOMAIN}`);
    if (!z.length) throw new Error(`зона ${DOMAIN} не видна токену`);
    return z[0].id;
  } catch (e) { if (noAccess(e) || /не видна/.test(e.message)) e.message = permissionHint + ` (${e.message})`; throw e; }
}

/** CNAME name → target (проксируется Cloudflare). Если запись уже есть и правильная, ничего не делает. */
export async function ensureCname(zone, name, target) {
  const fqdn = name === '@' ? DOMAIN : `${name}.${DOMAIN}`;
  const have = await cf(`/zones/${zone}/dns_records?name=${fqdn}`);
  const same = have.find(r => r.type === 'CNAME' && r.content === target);
  if (same) return 'есть';
  const clash = have.find(r => ['A', 'AAAA', 'CNAME'].includes(r.type));
  if (clash) { await cf(`/zones/${zone}/dns_records/${clash.id}`, { method: 'PATCH', body: { type: 'CNAME', name: fqdn, content: target, proxied: true } }); return 'обновлена'; }
  await cf(`/zones/${zone}/dns_records`, { method: 'POST', body: { type: 'CNAME', name: fqdn, content: target, proxied: true, comment: 'BeerMap' } });
  return 'создана';
}

/** Свой домен для проекта Pages (DNS + привязка в проекте). */
export async function ensurePagesDomain(project, hostname) {
  const { account } = env();
  const zone = await zoneId();
  const dns = await ensureCname(zone, hostname === DOMAIN ? '@' : hostname.replace(`.${DOMAIN}`, ''), `${project}.pages.dev`);
  const list = await cf(`/accounts/${account}/pages/projects/${project}/domains`);
  let d = list.find(x => x.name === hostname);
  if (!d) d = await cf(`/accounts/${account}/pages/projects/${project}/domains`, { method: 'POST', body: { name: hostname } });
  return `${hostname}: DNS ${dns}, статус ${d.status}`;
}

/** Свой домен для воркера (Cloudflare сам создаёт DNS и сертификат). */
export async function ensureWorkerDomain(service, hostname) {
  const { account } = env();
  const zone = await zoneId();
  const have = await cf(`/accounts/${account}/workers/domains?hostname=${hostname}`);
  if (have.some(d => d.service === service)) return `${hostname}: есть`;
  await cf(`/accounts/${account}/workers/domains`, { method: 'PUT', body: { hostname, service, environment: 'production', zone_id: zone } });
  return `${hostname}: привязан`;
}
