const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const email = 'student@patriots.uttyler.edu';
const success = { status: 200, body: { message: 'Code sent!' } };
function browser() {
  let now = 1000, nextTimer = 0;
  const elements = new Map(), requests = [], timers = new Map(), responses = [{ status: 401, body: {} }];
  const el = id => {
    if (!elements.has(id)) elements.set(id, { hidden: id !== 'view-email', disabled: false, value: '', textContent: '', events: {},
      addEventListener(event, fn) { this.events[event] = fn; }, focus() { this.focused = true; }, querySelector() { return el(id + '-submit'); } });
    return elements.get(id);
  };
  const context = { document: { getElementById: el }, window: { location: {} }, Date: { now: () => now },
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, {fn, at: now + ms}); return id; }, clearTimeout(id) { timers.delete(id); },
    async fetch(url, options) {
      requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
      assert.ok(responses.length, 'Unexpected request: ' + url);
      const r = await responses.shift();
      if (r instanceof Error) throw r;
      return { ok: r.status < 400, status: r.status, headers: { get: () => r.retryAfter ?? null }, json: async () => r.body };
    }
  };
  vm.runInNewContext(read('public/app.js'), context);
  const submit = id => el(id).events.submit({ preventDefault() {} });
  const resend = () => el('resend-btn').events.click();
  const advance = ms => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now && timers.has(id)) { timers.delete(id); t.fn(); } };
  async function issue() { await flush(); el('email').value = email; el('name').value = 'Student'; responses.push(success); await submit('email-form'); }
  return { el, requests, responses, advance, submit, resend, issue };
}
test('resend is a separate non-submit button on the verification screen', () => {
  const html = read('public/login.html');
  assert.match(html, /id="view-code"[\s\S]*id="resend-btn"[^>]*type="button"[^>]*disabled/);
  assert.match(html, /id="back-btn"/);
});
test('initial issuance starts a 60-second cooldown and blocks premature resends', async () => {
  const b = browser(); await b.issue();
  assert.equal(b.el('view-code').hidden, false); assert.equal(b.el('resend-btn').textContent, 'Resend code (60s)');
  assert.equal(b.el('resend-btn').disabled, true); await b.resend(); assert.equal(b.requests.length, 2);
  b.advance(59000); assert.equal(b.el('resend-btn').textContent, 'Resend code (1s)');
  b.advance(1000); assert.equal(b.el('resend-btn').disabled, false);
});
test('resend retains original address and name, clears stale input and restarts cooldown', async () => {
  const b = browser(); await b.issue(); b.advance(60000);
  b.el('email').value = 'other@uttyler.edu'; b.el('name').value = 'Other'; b.el('code').value = '123456';
  b.responses.push(success); await b.resend();
  assert.deepEqual(b.requests[2], {url:'/api/auth/request-code',body:{email,displayName:'Student'}});
  assert.equal(b.el('code-email').textContent,email); assert.equal(b.el('code').value,''); assert.equal(b.el('code').focused,true);
  assert.equal(b.el('resend-btn').disabled,true);
});
test('server rate limits retain the verification screen and honour Retry-After', async () => {
  const b = browser(); await b.issue(); b.advance(60000);
  b.responses.push({status:429,body:{error:'Too many requests.'},retryAfter:'120'}); await b.resend();
  assert.equal(b.el('message').textContent,'Too many requests.'); assert.equal(b.el('view-code').hidden,false);
  b.advance(60000); assert.equal(b.el('resend-btn').disabled,true); b.advance(60000); assert.equal(b.el('resend-btn').disabled,false);
  b.responses.push({status:429,body:{error:'Hourly quota.'}}); await b.resend(); assert.equal(b.el('resend-btn').textContent,'Resend code (60s)');
});
test('network failure leaves the code screen usable and allows later retry', async () => {
  const b = browser(); await b.issue(); b.advance(60000); b.responses.push(new Error('offline')); await b.resend();
  assert.match(b.el('message').textContent,/Check your connection/); assert.equal(b.el('code-form-submit').disabled,false);
  b.advance(60000); b.responses.push(success); await b.resend(); assert.equal(b.el('message').textContent,'Code sent!');
});
test('pending resend prevents duplicate requests, verification and switching email', async () => {
  const b = browser(); await b.issue(); b.advance(60000);
  let resolve; b.responses.push(new Promise(r => {resolve = r;})); const pending = b.resend();
  assert.equal(b.el('resend-btn').disabled,true); assert.equal(b.el('code-form-submit').disabled,true);
  await b.resend(); await b.submit('code-form'); b.el('back-btn').events.click();
  assert.equal(b.requests.length,3); assert.equal(b.el('view-code').hidden,false); resolve(success); await pending;
  assert.equal(b.el('code-form-submit').disabled,false);
});
test('pending verification blocks resend, then releases it after an invalid code', async () => {
  const b = browser(); await b.issue(); b.advance(60000);
  let resolve; b.responses.push(new Promise(r => {resolve = r;})); const pending = b.submit('code-form');
  assert.equal(b.el('resend-btn').disabled,true); await b.resend(); assert.equal(b.requests.length,3);
  resolve({status:400,body:{error:'Invalid code.'}}); await pending;
  assert.equal(b.el('resend-btn').disabled,false); assert.equal(b.el('message').textContent,'Invalid code.');
});
test('resend honours a short remaining server cooldown without extending it to 60 seconds',async()=>{
  const b=browser();await b.issue();b.advance(60000);
  b.responses.push({status:429,body:{error:'Please try again in 12 seconds.'},retryAfter:'12'});await b.resend();
  assert.equal(b.el('resend-btn').textContent,'Resend code (12s)');b.advance(12000);assert.equal(b.el('resend-btn').disabled,false);
});
test('long server cooldowns are displayed in minutes and seconds',async()=>{
  const b=browser();await b.issue();b.advance(60000);
  b.responses.push({status:429,body:{error:'Please try again in 24 minutes.'},retryAfter:'1417'});await b.resend();
  assert.equal(b.el('resend-btn').textContent,'Resend code (23m 37s)');b.advance(1417000);assert.equal(b.el('resend-btn').disabled,false);
});
