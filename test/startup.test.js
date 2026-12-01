const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { runStartupMigrations, startServer, startupMigrations } = require('../server/startup');

function fixture({ listenError } = {}) {
  const events = [];
  const pool = {};
  const server = new EventEmitter();
  const app = { listen(port) {
    events.push(['listen', port]);
    queueMicrotask(() => listenError ? server.emit('error', listenError) : server.emit('listening'));
    return server;
  } };
  return { events, server, options: { app, pool, port: 3001,
    startReservationExpiry(p) { assert.equal(p, pool); events.push('worker'); },
    log: { log() { events.push('log'); } } } };
}

test('startup waits for migrations before listening or starting the worker', async () => {
  const { events, server, options } = fixture();
  let finish;
  const pending = startServer({ ...options, migrate: () => new Promise(resolve => { finish = resolve; }) });
  assert.deepEqual(events, []);
  finish();
  assert.equal(await pending, server);
  assert.deepEqual(events, [['listen', 3001], 'worker', 'log']);
});

test('migration failure prevents the listener and worker from starting', async () => {
  const { events, options } = fixture();
  await assert.rejects(startServer({ ...options, migrate: async () => { throw new Error('migration failed'); } }), /migration failed/);
  assert.deepEqual(events, []);
});

test('listen failure prevents the worker and success log', async () => {
  const err = Object.assign(new Error('port in use'), { code: 'EADDRINUSE' });
  const { events, options } = fixture({ listenError: err });
  await assert.rejects(startServer({ ...options, migrate: async () => {} }), { code: 'EADDRINUSE' });
  assert.deepEqual(events, [['listen', 3001]]);
});

const sql = 'SELECT 1; SELECT 2;';
const checksum = require('node:crypto').createHash('sha256').update(sql).digest('hex');
function migrationFixture({ recorded, fail, rollbackFails = false } = {}) {
  const queries = [], releases = [];
  const error = Object.assign(new Error('sensitive database detail'), { code: '42P01' });
  const client = {
    async query(statement, params) {
      queries.push({ statement, params });
      if (statement === fail || (rollbackFails && statement === 'ROLLBACK')) throw error;
      return { rows: statement.startsWith('SELECT checksum') && recorded !== undefined ? [{checksum:recorded}] : [] };
    },
    release(value) { releases.push(value); }
  };
  return { pool: { async connect() { return client; } }, queries, releases, error };
}
const readFile = async (file, encoding) => {
  assert.ok(startupMigrations.some(name => file.endsWith(name)));
  assert.equal(encoding, 'utf8');
  return sql;
};

test('migration holds a transaction lock before DDL and records the checksum before commit', async () => {
  const f = migrationFixture();
  await runStartupMigrations(f.pool, { readFile });
  const statements = f.queries.map(q => q.statement);
  assert.equal(statements[0], 'BEGIN');
  assert.ok(statements.findIndex(s => s.includes('pg_advisory_xact_lock')) < statements.findIndex(s => s.startsWith('CREATE TABLE')));
  assert.ok(statements.includes(sql));
  assert.deepEqual(startupMigrations, ['roommate-messaging.sql', 'sample-data-fixes.sql']);
  assert.deepEqual(f.queries.filter(q => q.statement.startsWith('INSERT INTO')).map(q => q.params), startupMigrations.map(name => [name, checksum]));
  assert.match(statements.at(-2), /^INSERT INTO public.unimarket_schema_migrations/);
  assert.equal(statements.at(-1), 'COMMIT');
  assert.deepEqual(f.releases, [undefined]);
});
test('recorded migrations are skipped without rewriting their ledger records', async () => {
  const f = migrationFixture({ recorded: checksum });
  await runStartupMigrations(f.pool, { readFile });
  assert.ok(!f.queries.some(q => q.statement === sql || q.statement.startsWith('INSERT INTO')));
  assert.equal(f.queries.at(-1).statement, 'COMMIT');
});
test('checksum mismatch refuses startup and rolls back instead of applying edited SQL', async () => {
  const f = migrationFixture({ recorded: '0'.repeat(64) });
  await assert.rejects(runStartupMigrations(f.pool, { readFile }), /MIGRATION_CHECKSUM_MISMATCH/);
  assert.ok(!f.queries.some(q => q.statement === sql));
  assert.equal(f.queries.at(-1).statement, 'ROLLBACK');
  assert.equal(f.releases.length, 1);
});
test('Windows CRLF and LF produce the same migration checksum', async () => {
  const a = migrationFixture(), b = migrationFixture();
  await runStartupMigrations(a.pool, { readFile: async () => 'SELECT 1;\r\nSELECT 2;' });
  await runStartupMigrations(b.pool, { readFile: async () => 'SELECT 1;\nSELECT 2;' });
  assert.deepEqual(a.queries.filter(q => q.statement.startsWith('INSERT INTO')).map(q => q.params), b.queries.filter(q => q.statement.startsWith('INSERT INTO')).map(q => q.params));
});
test('migration errors roll back and do not disclose database details or record success', async () => {
  const f = migrationFixture({ fail: sql });
  await assert.rejects(runStartupMigrations(f.pool, { readFile }), e => e.cause === f.error && e.message === 'Startup migration roommate-messaging.sql failed (42P01).');
  assert.equal(f.queries.at(-1).statement, 'ROLLBACK');
  assert.ok(!f.queries.some(q => q.statement.startsWith('INSERT INTO')));
  assert.equal(f.releases.length, 1);
});
test('failed rollback discards the connection rather than returning it to the pool', async () => {
  const f = migrationFixture({ fail: sql, rollbackFails: true });
  await assert.rejects(runStartupMigrations(f.pool, { readFile }));
  assert.deepEqual(f.releases, [f.error]);
});
test('missing migration file prevents connection acquisition and fails startup', async () => {
  const err = Object.assign(new Error('file not found'), { code: 'ENOENT' });
  await assert.rejects(runStartupMigrations({ connect: async () => assert.fail('must not connect') }, {
    readFile: async () => { throw err; }
  }), e => e.cause === err && /ENOENT/.test(e.message));
});

test('an existing ledger with only the roommate migration applies and records only the upstream sample fix', async () => {
  const f = migrationFixture();
  const connect = f.pool.connect;
  f.pool.connect = async () => {
    const client = await connect();
    const query = client.query.bind(client);
    client.query = async (statement, params) => {
      const result = await query(statement, params);
      return statement.startsWith('SELECT checksum') && params[0] === 'roommate-messaging.sql' ? { rows: [{ checksum }] } : result;
    };
    return client;
  };
  await runStartupMigrations(f.pool, { readFile });
  assert.deepEqual(f.queries.filter(q => q.statement.startsWith('INSERT INTO')).map(q => q.params), [['sample-data-fixes.sql', checksum]]);
  assert.equal(f.queries.filter(q => q.statement === sql).length, 1);
});
