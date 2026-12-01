'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {CSP, securityHeaders, safeErrorId, requestError, configureHttpServer} = require('../server/http-security');
const root = path.join(__dirname, '..');
function response() {
  return {headers:{}, code:200, setHeader(k,v){this.headers[k]=v;}, status(n){this.code=n;return this;}, json(body){this.body=body;return this;}, destroy(){this.destroyed=true;}};
}
test('CSP prohibits arbitrary inline script and evaluation, while allowing local app scripts', () => {
  const script = CSP.split('; ').find(x => x.startsWith('script-src '));
  assert.match(script, /'self'/);
  assert.doesNotMatch(script, /unsafe-inline|unsafe-eval|https:|blob:|data:/);
  for (const directive of ["object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"]) assert.ok(CSP.includes(directive));
});
test('all inline HTML scripts are covered by the fixed offline retry hash and no inline handlers exist', () => {
  let count=0;
  for(const file of fs.readdirSync(path.join(root,'public')).filter(x=>x.endsWith('.html'))) {
    const html=fs.readFileSync(path.join(root,'public',file),'utf8').replace(/\r\n/g,'\n');
    assert.doesNotMatch(html, /<[^>]+\son[a-z]+\s*=/i, file);
    for(const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      if(!m[1].trim()) continue;
      count++;
      assert.ok(CSP.includes("'sha256-"+createHash('sha256').update(m[1]).digest('base64')+"'"),file);
    }
  }
  assert.equal(count,1);
});
test('policy retains photo previews, barcode decoding, fonts, local workers and dynamic styles', () => {
  for(const directive of ["img-src 'self' blob: data:","connect-src 'self' blob: data:","worker-src 'self' blob:","style-src 'self' 'unsafe-inline' https://fonts.googleapis.com","font-src 'self' https://fonts.gstatic.com"]) assert.ok(CSP.includes(directive));
  const res=response(); securityHeaders({},res,()=>{});
  assert.match(res.headers['Permissions-Policy'], /camera=\(self\)/);
  assert.match(res.headers['Permissions-Policy'], /microphone=\(\)/);
  assert.equal(res.headers['Cross-Origin-Resource-Policy'],'same-origin');
});
test('HSTS is only emitted in production', () => {
  const original=process.env.NODE_ENV;
  try { for(const mode of ['development','production']) {process.env.NODE_ENV=mode; const res=response();securityHeaders({},res,()=>{});assert.equal(res.headers['Strict-Transport-Security'],mode==='production'?'max-age=31536000':undefined);} }
  finally {if(original===undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV=original;}
});
test('known parser and client errors expose only fixed safe messages', () => {
  for(const status of [400,403,404,405,413,415,429]) {
    const res=response();requestError({status,message:'private student data',body:'private request'}, {}, res, ()=>assert.fail());
    assert.equal(res.code,status);assert.equal(typeof res.body.error,'string');assert.doesNotMatch(JSON.stringify(res.body),/private/);
  }
});
test('unknown errors use generic 500 and only log safe identifiers', () => {
  const logs=[];const original=console.error;
  try {console.error=(...args)=>logs.push(args);const res=response();requestError({status:999,code:'23505',detail:'student@example.invalid'}, {},res,()=>assert.fail());assert.equal(res.code,500);assert.doesNotMatch(JSON.stringify(res.body),/student/);assert.deepEqual(logs,[['Request failed:','23505']]);}
  finally {console.error=original;}
  assert.equal(safeErrorId({code:'ECONNREFUSED'}),'ECONNREFUSED');assert.equal(safeErrorId({code:'ERR_HTTP_HEADERS_SENT'}),'ERR_HTTP_HEADERS_SENT');assert.equal(safeErrorId({code:'secret\nvalue',message:'secret'}),'Error');
});
test('error handler does not attempt a second response after headers have been sent', () => {
  const res=response();res.headersSent=true;requestError(new Error('private'),{},res,()=>assert.fail());assert.equal(res.destroyed,true);assert.equal(res.body,undefined);
});
test('HTTP server receipt and keep-alive limits are explicit', () => {
  const server={};configureHttpServer(server);assert.deepEqual(server,{headersTimeout:15000,requestTimeout:120000,keepAliveTimeout:5000,maxHeadersCount:100});
});
test('server installs JSON limits and safe error handler after routes, without limiting multipart to JSON size', () => {
  const index=fs.readFileSync(path.join(root,'server/index.js'),'utf8');
  assert.match(index,/express\.json\(\{ limit: '100kb', strict: true, inflate: false \}\)/);
  assert.ok(index.indexOf("app.use('/api/listings', photoRoutes)") < index.indexOf('app.use(requestError)'));
  assert.match(index,/app\.use\('\/api', \(req, res\) => res\.status\(404\)/);
  const startup=fs.readFileSync(path.join(root,'server/startup.js'),'utf8');assert.match(startup,/configureHttpServer\(server\)/);
});
