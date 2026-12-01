'use strict';
// Run only against the isolated local development server. No account writes.
const assert = require('node:assert/strict');
const {gzipSync} = require('node:zlib');
const base = new URL(process.env.UNIMARKET_TEST_ORIGIN || 'http://localhost:3001');
assert.ok(base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname) && !base.username && !base.password, 'Local HTTP origin required');
async function request(path, options={}) {
  return fetch(new URL(path,base), {...options,redirect:'manual',signal:AbortSignal.timeout(10000)});
}
async function errorCheck(path,status,options,message) {
  const r=await request(path,options);
  assert.equal(r.status,status);
  assert.match(r.headers.get('content-type')||'',/application\/json/);
  assert.match(r.headers.get('cache-control')||'',/no-store/);
  assert.deepEqual(await r.json(),{error:message});
}
(async()=>{
  const page=await request('/post.html');
  assert.equal(page.status,200);
  const csp=page.headers.get('content-security-policy')||'';
  assert.match(csp,/script-src 'self'/);
  assert.doesNotMatch(csp.split(';').find(x=>x.trim().startsWith('script-src'))||'',/unsafe-inline|unsafe-eval/);
  assert.match(page.headers.get('permissions-policy')||'',/camera=\(self\)/);
  assert.equal(page.headers.get('strict-transport-security'),null);
  assert.equal(page.headers.get('x-powered-by'),null);
  await page.text();
  console.log('PASS page security headers preserve same-origin camera access');
  const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body});
  await errorCheck('/api/auth/request-code',400,post('{"private":"not-valid-json"'),'Invalid request.');
  console.log('PASS malformed JSON returns safe 400');
  await errorCheck('/api/auth/request-code',413,post(JSON.stringify({padding:'x'.repeat(110*1024)})),'Request is too large.');
  console.log('PASS oversized JSON returns safe 413');
  await errorCheck('/api/auth/request-code',415,{...post(gzipSync('{}')),headers:{'Content-Type':'application/json','Content-Encoding':'gzip'}},'Unsupported request format.');
  console.log('PASS compressed JSON returns safe 415');
  await errorCheck('/api/__unimarket_qa_missing__',404,{},'Not found.');
  console.log('PASS unknown API route returns safe JSON 404');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
