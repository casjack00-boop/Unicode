'use strict';
// Read-only external HTTPS probe. No cookies, credentials, redirects or database access.
const { CSP } = require('../server/http-security');

async function checkDeployment(origin, fetcher = globalThis.fetch) {
  let url;
  try { url = new URL(origin); } catch { throw new Error('Canonical HTTPS origin required.'); }
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Canonical HTTPS origin required.');
  const response = await fetcher(`${origin}/api/health`, {
    redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' }
  });
  const cache = (response.headers.get('cache-control') || '').split(',').map(x => x.trim().toLowerCase());
  const hsts = (response.headers.get('strict-transport-security') || '').split(';').map(x => x.trim());
  const ages = hsts.map(x => /^max-age=(\d+)$/i.exec(x)).filter(Boolean);
  if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '') ||
      !cache.includes('no-store') || ages.length !== 1 || Number(ages[0][1]) < 31536000 ||
      response.headers.get('content-security-policy') !== CSP) {
    throw new Error('Unexpected health status or missing security headers.');
  }
  const body = await response.json();
  if (body?.status !== 'ok' || body.database !== 'connected' || Object.keys(body).length !== 2) {
    throw new Error('Unexpected production health response.');
  }
}
if (require.main === module) {
  const probe = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
    ? Promise.reject(new Error('TLS verification disabled.'))
    : checkDeployment(process.env.UNIMARKET_PUBLIC_ORIGIN);
  probe.then(() => {
    console.log('PASS public HTTPS health, security headers and production readiness response.');
  }).catch(() => {
    console.error('Deployment health probe failed. Check HTTPS, proxy, security headers and database readiness.');
    process.exitCode = 1;
  });
}
module.exports = { checkDeployment };
