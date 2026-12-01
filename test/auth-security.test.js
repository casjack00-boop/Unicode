'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const rules = require('../server/auth-rules');
const source = name => fs.readFileSync(path.join(__dirname, '../server', name), 'utf8');
const email = 'student@uttyler.edu';
const token = 'a'.repeat(64);
const key = Buffer.alloc(32, 7);
const codeHash = value => rules.codeHash(email,value,key);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function setup({ mode = 'email', send, mark = 1, failDelete = false, record = { id: 8, code_hash: codeHash('123456'), attempts: 0, delivered_by_email: true }, env = {}, throttle, recent = [], failures = [], updateFailures } = {}) {
  const routes = {}, calls = [], logs = [];
  let released = 0;
  const router = { get() {}, post(route, fn) { routes[route] = fn; } };
  const client = { async query(sql, params) {
    calls.push({ sql, params, via: 'client' });
    if (sql.includes('FROM users WHERE email')) return { rows: [{ id: 7, suspended_at: null }] };
    if (sql.includes('AS hourly_retry')) return { rows: recent };
    if (sql.includes('AS retry_after')) return { rows: failures };
    if (sql.includes('attempts=attempts+1') && updateFailures) updateFailures(failures,record);
    if (sql.includes('INSERT INTO verification_codes')) return { rows: [{ id: 8 }] };
    if (sql.includes('SELECT id,code_hash')) return { rows: record ? [record] : [] };
    return { rows: [] };
  }, release() { released++; } };
  const pool = { async connect() { calls.push({ sql: 'CONNECT' }); return client; }, async query(sql, params) {
    calls.push({ sql, params, via: 'pool' });
    if (failDelete && sql.startsWith('DELETE FROM sessions')) throw Object.assign(Error('private database detail'), { code: '08006' });
    return { rowCount: mark, rows: [] };
  } };
  vm.runInNewContext(source('routes/auth.js'), { module: {}, process: { env }, console: { error: (...args) => logs.push(args) }, require(name) {
    if (name === 'express') return { Router: () => router };
    if (name === 'crypto') return crypto;
    if (name === '../auth-rules') return { ...rules, sessionCookieOptions: () => rules.sessionCookieOptions(env), verificationKey: () => key };
    if (name === '../auth-throttle') return {...require('../server/auth-throttle'), ...(throttle ? {createAuthThrottle: () => throttle} : {})};
    if (name === '../db') return pool;
    if (name === '../mail') return { mailMode: () => mode, async sendCode(address, code) {
      calls.push({ sql: 'SEND', address, code, released });
      return send ? send(address, code) : mode === 'email';
    } };
    if (name === '../requireUser') return () => {};
    throw Error(name);
  } });
  return { calls, logs, get released() { return released; }, async request(route, body, cookies = {}, address = '127.0.0.1') {
    const res = { code: 200, status(n) { this.code = n; return this; }, json(value) { this.body = value; return this; },
      setHeader(name, value) { this.headers ??= {}; this.headers[name] = value; }, cookie(name, value, options) { this.cookieSet = { name, value, options }; }, clearCookie(name, options) { this.cleared = { name, options }; } };
    await routes[route]({ body, cookies, socket:{remoteAddress:address} }, res); return res;
  } };
}
test('student mailbox accepts one canonical UT Tyler address and rejects address lists and malformed local parts', () => {
  assert.equal(rules.studentEmail('  A.B+tag@PATRIOTS.UTTYLER.EDU '), 'a.b+tag@patriots.uttyler.edu');
  for (const bad of ['a,b@uttyler.edu','a;b@uttyler.edu','<a@uttyler.edu>','a..b@uttyler.edu','.a@uttyler.edu','a.@uttyler.edu','a@uttyler.edu.evil','a\0@uttyler.edu','a'.repeat(65)+'@uttyler.edu', ['a@uttyler.edu'], 123]) assert.equal(rules.studentEmail(bad), null);
});
test('request and verification reject malformed input before database access', async () => {
  const s = setup();
  for (const body of [{email:'a,b@uttyler.edu'}, {email,displayName:{}}, {email,displayName:'a\0b'}]) assert.equal((await s.request('/request-code', body)).code, 400);
  for (const body of [{email:['student@uttyler.edu'],code:'123456'}, {email,code:123456}, {email,code:'12345'}]) assert.equal((await s.request('/verify-code',body)).code,400);
  assert.equal(s.calls.length,0);
});
test('code issuance commits and releases the database client before external email delivery', async () => {
  const s=setup(); const r=await s.request('/request-code',{email,displayName:'Student'});
  assert.equal(r.code,200); assert.equal(s.released,1);
  const delivery=s.calls.find(c=>c.sql==='SEND'); assert.equal(delivery.released,1); assert.match(delivery.code,/^\d{6}$/);
  assert.ok(s.calls.findIndex(c=>c.sql==='COMMIT')<s.calls.indexOf(delivery));
  const marked=s.calls.at(-1); assert.equal(marked.via,'pool'); assert.match(marked.sql,/NOT used AND expires_at>now\(\)/);
});
test('failed or mismatched email delivery invalidates only the issued code', async () => {
  for (const send of [async()=>{throw Error('SMTP failed');},async()=>false]) {
    const s=setup({send}); const r=await s.request('/request-code',{email}); assert.equal(r.code,503); assert.equal(s.released,1);
    assert.equal(s.calls.at(-1).sql,'UPDATE verification_codes SET used=true WHERE id=$1'); assert.equal(s.calls.at(-1).params[0],8);
  }
});
test('superseded or expired email delivery never reports an active code', async () => {
  const s=setup({mark:0}); assert.equal((await s.request('/request-code',{email})).code,409); assert.equal(s.released,1);
});
test('console mode remains functional without marking email delivery', async () => {
  const s=setup({mode:'console'}); assert.equal((await s.request('/request-code',{email})).code,200); assert.equal(s.released,1);
  assert.ok(!s.calls.some(c=>c.via==='pool'));
});
test('code comparison rejects malformed hashes and incorrect codes', () => {
  assert.equal(rules.matchesCodeHash(email,'123456',codeHash('123456'),key),true);
  assert.equal(rules.matchesCodeHash(email,'123457',codeHash('123456'),key),false);
  for(const h of [null,'abc','z'.repeat(64)])assert.equal(rules.matchesCodeHash(email,'123456',h,key),false);
});
test('verification consumes the code before issuing a session and uses secure production cookie options', async () => {
  const s=setup({env:{NODE_ENV:'production'}}); const r=await s.request('/verify-code',{email,code:'123456'});
  assert.equal(r.code,200); assert.ok(rules.validSessionToken(r.cookieSet.value)); assert.equal(r.cookieSet.options.secure,true); assert.equal(r.cookieSet.options.httpOnly,true); assert.equal(r.cookieSet.options.path,'/');
  const used=s.calls.findIndex(c=>c.sql.startsWith('UPDATE verification_codes SET used=true'));
  const issued=s.calls.findIndex(c=>c.sql.startsWith('INSERT INTO sessions'));
  assert.ok(used>=0&&issued>used); assert.equal(s.calls[issued].params[0],hash(r.cookieSet.value));
});
test('incorrect and exhausted verification codes cannot create sessions', async () => {
  for (const [record,code] of [[{id:8,code_hash:codeHash('123456'),attempts:0,delivered_by_email:true},'999999'],[{id:8,code_hash:codeHash('123456'),attempts:5,delivered_by_email:true},'123456'],[null,'123456']]) {
    const s=setup({record}); const r=await s.request('/verify-code',{email,code}); assert.equal(r.code,400); assert.ok(!s.calls.some(c=>c.sql.startsWith('INSERT INTO sessions'))); assert.equal(r.cookieSet,undefined);
    if(record?.attempts===0) assert.ok(s.calls.some(c=>c.sql.includes('attempts=attempts+1')));
  }
});
test('logout revokes valid tokens and clears cookie with matching options', async () => {
  const s=setup({env:{NODE_ENV:'production'}}); const r=await s.request('/logout',{}, {session:token}); assert.equal(r.code,200); assert.equal(s.calls[0].params[0],hash(token)); assert.equal(r.cleared.options.secure,true); assert.equal(r.cleared.options.path,'/');
});
test('logout failure retains cookie for retry and never reports success or logs private details', async () => {
  const s=setup({failDelete:true}); const r=await s.request('/logout',{}, {session:token}); assert.equal(r.code,503); assert.equal(r.cleared,undefined); assert.equal(r.body.ok,undefined); assert.equal(s.logs[0][1],'08006');
});
test('malformed session cookies cannot reach database on logout or session lookup', async () => {
  for (const bad of [null,{},['x'],'a'.repeat(63),'g'.repeat(64)]) {
    const s=setup(); const r=await s.request('/logout',{}, {session:bad}); assert.equal(r.code,200); assert.equal(s.calls.length,0); assert.ok(r.cleared);
    const module={exports:{}};
    vm.runInNewContext(source('requireUser.js'), {module,console,require(name){if(name==='crypto')return crypto;if(name==='./auth-rules')return rules;if(name==='./mail')return {mailMode:()=>assert.fail('Unexpected mail lookup')};if(name==='./db')return {query:()=>assert.fail('Unexpected database lookup')};throw Error(name);}});
    const res={status(n){this.code=n;return this;},json(){}};
    await module.exports({cookies:{session:bad}},res,()=>assert.fail('Unexpected access')); assert.equal(res.code,401);
  }
});

test('throttled authentication returns 429 before database access or delivery', async () => {
  const kinds=[];
  const s=setup({throttle:(kind,address)=>{kinds.push([kind,address]);return 42;}});
  for(const [route,body] of [['/request-code',{email}],['/verify-code',{email,code:'123456'}]]) {
    const r=await s.request(route,body); assert.equal(r.code,429); assert.equal(r.headers['Retry-After'],'42');
  }
  assert.deepEqual(kinds,[['request','127.0.0.1'],['verify','127.0.0.1']]); assert.equal(s.calls.length,0);
});
test('issuance stores an account-bound keyed hash and prunes only old expired records', async () => {
  const s=setup(); assert.equal((await s.request('/request-code',{email})).code,200);
  const sent=s.calls.find(x=>x.sql==='SEND');
  const inserted=s.calls.find(x=>x.sql.includes('INSERT INTO verification_codes'));
  assert.equal(inserted.params[1],codeHash(sent.code));
  const prune=s.calls.find(x=>x.sql.startsWith('DELETE FROM verification_codes'));
  assert.match(prune.sql,/user_id=\$1 AND created_at<now\(\)-interval '24 hours' AND expires_at<=now\(\)/);
  assert.equal(prune.params[0],7);
});

test('short resend cooldown reports the actual remaining time without issuing a code', async()=>{
  const s=setup({recent:[{hourly_retry:3573,cooldown_retry:33}]});
  const r=await s.request('/request-code',{email});
  assert.equal(r.code,429);assert.equal(r.headers['Retry-After'],'33');assert.equal(r.body.retryAfter,33);
  assert.match(r.body.error,/33 seconds/);assert.ok(!s.calls.some(c=>c.sql==='SEND'));
});
test('nine requests are allowed but the tenth stored request imposes the rolling hourly deadline',async()=>{
  const recent=Array.from({length:10},(_,i)=>({hourly_retry:3600-i*240,cooldown_retry:0}));
  assert.equal((await setup({recent:recent.slice(0,9)}).request('/request-code',{email})).code,200);
  const s=setup({recent});const r=await s.request('/request-code',{email});
  assert.equal(r.code,429);assert.equal(r.headers['Retry-After'],'1440');assert.match(r.body.error,/10 per hour.*24 minutes/);
  assert.ok(!s.calls.some(c=>c.sql==='SEND'));
});
test('account failure budget persists across old used codes and blocks both authentication endpoints',async()=>{
  const failures=[{attempts:5,retry_after:900},{attempts:5,retry_after:2400}];
  const s=setup({failures});
  for(const [route,body] of [['/request-code',{email}],['/verify-code',{email,code:'123456'}]]){
    const r=await s.request(route,body);assert.equal(r.code,429);assert.equal(r.headers['Retry-After'],'900');assert.match(r.body.error,/15 minutes/);
  }
  assert.ok(!s.calls.some(c=>c.sql==='SEND'||c.sql.includes('INSERT INTO sessions')));
  const q=s.calls.find(c=>c.sql.includes('AS retry_after'));assert.match(q.sql,/attempts>0.*70 minutes/);assert.doesNotMatch(q.sql,/NOT used/);
});
test('tenth wrong guess commits the failure and returns the account retry deadline',async()=>{
  const failures=[{attempts:5,retry_after:600},{attempts:4,retry_after:2400}];
  const s=setup({failures,record:{id:8,code_hash:codeHash('123456'),attempts:4,delivered_by_email:true},updateFailures:rows=>rows[1].attempts++});
  const r=await s.request('/verify-code',{email,code:'999999'});assert.equal(r.code,429);assert.equal(r.headers['Retry-After'],'600');
  assert.ok(s.calls.some(c=>c.sql==='COMMIT'));assert.equal(r.cookieSet,undefined);
});
test('incorrect code reports the lesser remaining budget and distinguishes expiry and per-code exhaustion',async()=>{
  const r=await setup({failures:[{attempts:5,retry_after:1200},{attempts:3,retry_after:2400}],record:{id:8,code_hash:codeHash('123456'),attempts:3,delivered_by_email:true}}).request('/verify-code',{email,code:'999999'});
  assert.equal(r.body.attemptsRemaining,1);assert.match(r.body.error,/1 attempt remaining/);
  for(const [record,message] of [[{id:8,expired:true,attempts:0,delivered_by_email:true},/expired/],[{id:8,attempts:5,delivered_by_email:true},/Too many incorrect attempts for this code/]]){
    const s=setup({record});const r=await s.request('/verify-code',{email,code:'123456'});assert.equal(r.code,400);assert.match(r.body.error,message);assert.equal(r.cookieSet,undefined);
  }
});
test('retry deadline frees enough old failures, not just the oldest row',()=>{
  assert.deepEqual(rules.attemptBudget([{attempts:1,retry_after:15},{attempts:4,retry_after:60},{attempts:6,retry_after:90}]),{total:11,retry:60});
  assert.deepEqual(rules.attemptBudget([{attempts:9,retry_after:10}]),{total:9,retry:0});
});
