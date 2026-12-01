const test = require('node:test');
const assert = require('node:assert/strict');
const { pruneAuthenticationRecords, sweepAuthentication } = require('../server/auth-maintenance');
const { startPeriodicWorker } = require('../server/periodic-worker');

function fixture({ fail, rollbackFail } = {}) {
  const queries = [], releases = [];
  const failure = Object.assign(new Error('private detail'), { code: '57014' });
  const client = { async query(sql, params) {
    queries.push({ sql, params });
    if ((fail && sql.includes(fail)) || (rollbackFail && sql === 'ROLLBACK')) throw failure;
    return { rowCount: sql.includes('DELETE FROM sessions') ? 2 : 3 };
  }, release(error) { releases.push(error); } };
  return { client, pool: { async connect() { return client; } }, queries, releases, failure };
}
test('authentication cleanup deletes only expired sessions and codes older than 24 hours, in bounded locked batches', async () => {
  const f = fixture();
  assert.deepEqual(await pruneAuthenticationRecords(f.client), { sessions: 2, codes: 3 });
  assert.match(f.queries[0].sql, /WHERE expires_at <= now\(\)/);
  assert.match(f.queries[1].sql, /created_at < now\(\) - interval '24 hours' AND expires_at <= now\(\)/);
  for (const q of f.queries) {
    assert.match(q.sql, /LIMIT \$1 FOR UPDATE SKIP LOCKED/);
    assert.deepEqual(q.params, [500]);
  }
});
test('authentication cleanup commits both deletes in a transaction with bounded query and lock times', async () => {
  const f = fixture();
  await sweepAuthentication(f.pool);
  assert.equal(f.queries[0].sql, 'BEGIN');
  assert.match(f.queries[1].sql, /statement_timeout = '5s'/);
  assert.match(f.queries[2].sql, /lock_timeout = '1s'/);
  assert.equal(f.queries.at(-1).sql, 'COMMIT');
  assert.deepEqual(f.releases, [undefined]);
});
test('cleanup failure rolls back and releases the connection; failed rollback discards it', async () => {
  for (const rollbackFail of [false,true]) {
    const f = fixture({ fail: 'DELETE FROM verification_codes', rollbackFail });
    await assert.rejects(sweepAuthentication(f.pool), e => e === f.failure);
    assert.equal(f.queries.at(-1).sql, 'ROLLBACK');
    assert.deepEqual(f.releases, [rollbackFail ? f.failure : undefined]);
  }
});
test('stopping a periodic worker waits for the current sweep and prevents further scheduling', async () => {
  let release, calls = 0;
  const stop = startPeriodicWorker(() => { calls++; return new Promise(r => { release = r; }); }, { interval: 5, label: 'test' });
  await Promise.resolve();
  let stopped = false;
  const done = stop().then(() => { stopped = true; });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls, 1); assert.equal(stopped, false);
  release(); await done;
  assert.equal(stopped, true);
  await new Promise(r => setTimeout(r, 15));
  assert.equal(calls, 1);
});
test('worker failures log only an error code and stop remains usable', async () => {
  const logs = [];
  const stop = startPeriodicWorker(() => { throw Object.assign(new Error('private detail'), {code:'57014'}); }, {
    interval: 60000, label: 'test', log: {error(...args) { logs.push(args); }}
  });
  await stop();
  assert.deepEqual(logs, [['test','57014']]);
});
