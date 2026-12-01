// Guarded check of the startup migration ledger. No test data is created.
'use strict';
const assert = require('node:assert/strict');
const { loadIntegrationEnvironment, verifyIntegrationDatabase } = require('./integration-environment');
let pool;
const {runStartupMigrations,startupMigrations} = require('../server/startup');
async function run() {
  const config = loadIntegrationEnvironment();
  pool = require('../server/db');
  await verifyIntegrationDatabase(pool, config);
  const read = async () => (await pool.query('SELECT filename,checksum,applied_at::text FROM public.unimarket_schema_migrations ORDER BY filename')).rows;
  const before = await read();
  for (const filename of startupMigrations) assert.ok(before.some(row => row.filename === filename && /^[0-9a-f]{64}$/.test(row.checksum)));
  console.log('PASS startup recorded all registered migrations');
  await Promise.all([runStartupMigrations(pool),runStartupMigrations(pool),runStartupMigrations(pool)]);
  assert.deepEqual(await read(),before);
  console.log('PASS three parallel migration runs preserve the existing ledger');
}
run().catch(error => { console.error('Migration check failed:',error.message); process.exitCode=1; }).finally(() => pool?.end());
