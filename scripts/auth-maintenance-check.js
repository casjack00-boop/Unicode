// Exercise the production cleanup SQL on temporary tables, never real accounts.
'use strict';
const assert = require('node:assert/strict');
const { loadIntegrationEnvironment, verifyIntegrationDatabase } = require('./integration-environment');
let pool;
const { pruneAuthenticationRecords } = require('../server/auth-maintenance');
async function run() {
  const config = loadIntegrationEnvironment();
  pool = require('../server/db');
  const client = await pool.connect();
  let discard, began = false;
  try {
    await verifyIntegrationDatabase(client, config);
    await client.query('BEGIN');
    began = true;
    // Use the actual schema's column types and defaults, but not its foreign keys.
    // Temporary relations shadow the production names only on this connection.
    await client.query('CREATE TEMP TABLE sessions (LIKE public.sessions INCLUDING ALL) ON COMMIT DROP');
    await client.query('CREATE TEMP TABLE verification_codes (LIKE public.verification_codes INCLUDING ALL) ON COMMIT DROP');
    await client.query(`INSERT INTO pg_temp.sessions(token_hash,user_id,expires_at)
      VALUES ('expired',1,now()-interval '1 second'),('active',1,now()+interval '1 hour')`);
    // Explicit IDs avoid advancing the real serial sequence inherited by LIKE.
    await client.query(`INSERT INTO pg_temp.verification_codes(id,user_id,code_hash,expires_at,created_at,attempts,used) VALUES
      (1,1,'fixture',now()-interval '1 day',now()-interval '25 hours',5,true),
      (2,1,'fixture',now()-interval '1 minute',now()-interval '15 minutes',5,true),
      (3,1,'fixture',now()+interval '5 minutes',now()-interval '5 minutes',0,false),
      (4,1,'fixture',now()+interval '1 hour',now()-interval '25 hours',0,false)`);
    assert.deepEqual(await pruneAuthenticationRecords(client), {sessions:1,codes:1});
    assert.deepEqual((await client.query('SELECT token_hash FROM pg_temp.sessions')).rows.map(r=>r.token_hash), ['active']);
    console.log('PASS expired sessions removed; active sessions retained');
    assert.deepEqual((await client.query('SELECT id FROM pg_temp.verification_codes ORDER BY id')).rows.map(r=>r.id), [2,3,4]);
    console.log('PASS recent verification failures and unexpired codes retained');
    await client.query(`INSERT INTO pg_temp.sessions(token_hash,user_id,expires_at)
      SELECT 'batch-'||i,1,now()-interval '1 hour' FROM generate_series(1,501) AS g(i)`);
    assert.deepEqual(await pruneAuthenticationRecords(client), {sessions:500,codes:0});
    assert.deepEqual(await pruneAuthenticationRecords(client), {sessions:1,codes:0});
    assert.deepEqual(await pruneAuthenticationRecords(client), {sessions:0,codes:0});
    console.log('PASS cleanup is bounded and repeatable');
  } finally {
    try { if (began) await client.query('ROLLBACK'); }
    catch (error) { discard = error; throw error; }
    finally { client.release(discard); }
  }
}
run().catch(error => { console.error('Maintenance check failed:', error.message); process.exitCode=1; }).finally(()=>pool?.end());
