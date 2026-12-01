// Guarded integration check. Synthetic accounts; never attempts live delivery.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadIntegrationEnvironment, verifyIntegrationDatabase } = require('./integration-environment');
let pool, base, safeDatabase = false;
const tag = crypto.randomBytes(8).toString('hex');
const ids = [];
async function student(role) {
  const email=`auth-limits-${tag}-${role}@patriots.uttyler.edu`;
  const {rows:[row]}=await pool.query('INSERT INTO users(email,display_name) VALUES($1,$2) RETURNING id',[email,'QA authentication']);
  ids.push(row.id);return {id:row.id,email};
}
async function code(user, age, attempts=0, used=true) {
  // Deliberately invalid hash: no actual verification code or secret needed.
  await pool.query(`INSERT INTO verification_codes(user_id,code_hash,created_at,expires_at,attempts,used)
    VALUES($1,'qa-invalid-hash',now()-$2::int*interval '1 second',now()+ (600-$2::int)*interval '1 second',$3,$4)`,[user.id,age,attempts,used]);
}
async function post(route,user,extra={}) {
  const r=await fetch(base+'/api/auth/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,...extra}),redirect:'manual',signal:AbortSignal.timeout(10000)});
  return {status:r.status,retry:Number(r.headers.get('Retry-After')),body:await r.json()};
}
function limited(r,min,max,pattern){assert.equal(r.status,429);assert.ok(r.retry>=min&&r.retry<=max,`Unexpected retry: ${r.retry}`);assert.equal(r.body.retryAfter,r.retry);assert.match(r.body.error,pattern);}
async function run(){
  const config = loadIntegrationEnvironment({ http: true });
  base = config.origin;
  pool = require('../server/db');
  await verifyIntegrationDatabase(pool, config);
  safeDatabase = true;
  const cooldown=await student('cooldown');await code(cooldown,20);
  limited(await post('request-code',cooldown),1,40,/requested recently/);
  console.log('PASS cooldown returns a specific Retry-After');
  const hourly=await student('hourly');for(let i=0;i<10;i++)await code(hourly,120+i*240);
  limited(await post('request-code',hourly),1200,1320,/10 per hour/);
  console.log('PASS tenth stored request enforces the rolling hourly quota');
  const failed=await student('failed');await code(failed,500,5);await code(failed,100,4,false);
  limited(await post('verify-code',failed,{code:'000000'}),3500,3700,/incorrect verification attempts/);
  limited(await post('request-code',failed),3500,3700,/incorrect verification attempts/);
  const {rows:[totals]}=await pool.query('SELECT sum(attempts)::int AS n FROM verification_codes WHERE user_id=$1',[failed.id]);assert.equal(totals.n,10);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM sessions WHERE user_id=$1',[failed.id])).rows[0].n,0);
  console.log('PASS ten failures across codes persist and block further issuance and verification');
  const expired=await student('expired');await code(expired,700,0,false);
  const r=await post('verify-code',expired,{code:'000000'});assert.equal(r.status,400);assert.match(r.body.error,/expired/);
  console.log('PASS expired verification code returns the correct message');
}
run().catch(e=>{console.error('FAIL:',e.message);process.exitCode=1;}).finally(async()=>{
  if (!pool) return;
  try{if(safeDatabase && ids.length){await pool.query('DELETE FROM users WHERE id=ANY($1::int[]) AND email LIKE $2',[ids,`auth-limits-${tag}-%`]);console.log('Temporary QA accounts removed.');}}
  catch(e){console.error('QA cleanup failed:',e.code||e.name);process.exitCode=1;}
  finally{await pool.end();}
});
