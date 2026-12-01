'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {sourceKey,createAuthThrottle,enforceAuthThrottle}=require('../server/auth-throttle');
const {verificationKey,codeHash,matchesCodeHash}=require('../server/auth-rules');
const limits={request:{sourceMax:2,sourceMs:10000,globalMax:3,globalMs:5000},verify:{sourceMax:3,sourceMs:10000,globalMax:5,globalMs:5000}};
test('source throttles count cross-account traffic and recover at expiration',()=>{
  let t=0; const check=createAuthThrottle({now:()=>t,limits});
  assert.equal(check('request','192.0.2.1'),0);assert.equal(check('request','192.0.2.1'),0);
  assert.equal(check('request','192.0.2.1'),10);t=9999;assert.equal(check('request','192.0.2.1'),1);t=10000;assert.equal(check('request','192.0.2.1'),0);
});
test('global limiter caps distributed requests and has a separate verification budget',()=>{
  let t=0; const check=createAuthThrottle({now:()=>t,limits});
  for(let i=1;i<=3;i++)assert.equal(check('request',`192.0.2.${i}`),0);
  assert.equal(check('request','192.0.2.4'),5);assert.equal(check('verify','192.0.2.4'),0);
  t=5000;assert.equal(check('request','192.0.2.4'),0);
});
test('IPv6 privacy addresses share a /64 and mapped IPv4 uses the same key',()=>{
  assert.equal(sourceKey('::ffff:192.0.2.1'),'192.0.2.1');assert.equal(sourceKey('::ffff:c000:201'),'192.0.2.1');
  assert.equal(sourceKey('2001:0db8:0001:0002:abcd::1'),sourceKey('2001:db8:1:2::3'));
  assert.notEqual(sourceKey('2001:db8:1:2::3'),sourceKey('2001:db8:1:3::3'));assert.equal(sourceKey(undefined),'unknown');
});
test('bounded source storage refuses new keys without evicting active counters',()=>{
  let t=0;const check=createAuthThrottle({now:()=>t,limits,maxSources:1});
  assert.equal(check('request','192.0.2.1'),0);assert.equal(check('request','192.0.2.2'),60);
  assert.equal(check('request','192.0.2.1'),0);assert.equal(check('request','192.0.2.1'),10);
  t=60000;assert.equal(check('request','192.0.2.2'),0);
});
test('forwarding headers cannot change the transport-peer rate-limit identity',()=>{
  const seen=[];const req={socket:{remoteAddress:'192.0.2.1'},headers:{'x-forwarded-for':'198.51.100.5'}};
  const res={setHeader(k,v){this[k]=v;},status(n){this.code=n;return this;},json(x){this.body=x;}};
  assert.equal(enforceAuthThrottle((kind,ip)=>{seen.push(ip);return 10;},'request',req,res),false);
  assert.deepEqual(seen,['192.0.2.1']);assert.equal(res.code,429);assert.equal(res['Retry-After'],'10');
});
test('production requires a valid 32-byte secret; development fallback is stable within process',()=>{
  for(const env of [{NODE_ENV:'production'},{UNIMARKET_CODE_SECRET:''},{UNIMARKET_CODE_SECRET:'weak'}])assert.throws(()=>verificationKey(env),/not configured/);
  assert.deepEqual(verificationKey({}),verificationKey({}));assert.deepEqual(verificationKey({NODE_ENV:'production',UNIMARKET_CODE_SECRET:'ab'.repeat(32)}),Buffer.alloc(32,0xab));
});
test('keyed hashes reject legacy hashes, other accounts and wrong secrets or codes',()=>{
  const key=Buffer.alloc(32,7),email='student@uttyler.edu',code='000123',hash=codeHash(email,code,key);
  assert.match(hash,/^v1:[a-f0-9]{64}$/);assert.equal(matchesCodeHash(email,code,hash,key),true);
  assert.equal(matchesCodeHash('other@uttyler.edu',code,hash,key),false);assert.equal(matchesCodeHash(email,code,hash,Buffer.alloc(32,8)),false);
  assert.equal(matchesCodeHash(email,'000124',hash,key),false);assert.equal(matchesCodeHash(email,code,crypto.createHash('sha256').update(code).digest('hex'),key),false);
});
test('default shared-network limits allow 60 requests and 200 verifications per ten minutes',()=>{
  const check=createAuthThrottle({now:()=>0});
  for(const [kind,cap] of [['request',60],['verify',200]]){
    for(let i=0;i<cap;i++)assert.equal(check(kind,'192.0.2.1'),0);
    assert.equal(check(kind,'192.0.2.1'),600);
  }
});
