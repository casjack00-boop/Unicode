'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { preflightConfig, inspectDatabase, TABLES, main } = require('../scripts/deployment-preflight');
const { checkDeployment } = require('../scripts/deployment-health');
const { CSP } = require('../server/http-security');
const { healthHandler } = require('../server/health');
const { startupMigrations } = require('../server/startup');

function environment(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'um-deploy-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo'), upload = path.join(base, 'uploads');
  fs.mkdirSync(root); fs.mkdirSync(upload);
  return { env: { NODE_ENV: 'production', DATABASE_URL: 'postgres://app:private@localhost/market',
    UNIMARKET_PUBLIC_ORIGIN: 'https://market.example', UNIMARKET_PROXY_MODE: 'local',
    UNIMARKET_UPLOAD_DIR: upload, UNIMARKET_CODE_SECRET: randomBytes(32).toString('hex') },
    options: { root, mailMode: () => 'email', checkAssets() {} } };
}
test('preflight requires explicit production and preserves existing configuration validation', t => {
  const { env, options } = environment(t);
  assert.equal(preflightConfig(env, options).production, true);
  for (const overrides of [{ NODE_ENV: 'development' }, { UNIMARKET_INTEGRATION_MODE: 'ci' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' }, { UNIMARKET_PUBLIC_ORIGIN: 'http://market.example' }, { UNIMARKET_UPLOAD_DIR: 'relative' }]) {
    assert.throws(() => preflightConfig({ ...env, ...overrides }, options));
  }
  assert.throws(() => preflightConfig(env, { ...options, checkAssets() { throw Error('missing assets'); } }), /missing assets/);
});
test('preflight CLI refuses missing flags and nonproduction before loading dependencies', async () => {
  const log = { log() {}, error() {} };
  assert.equal(await main([], {}, log), 1);
  assert.equal(await main(['--database'], { NODE_ENV: 'development' }, log), 1);
});
const sql = 'SELECT 1;\n';
const checksum = createHash('sha256').update(sql).digest('hex');
function fakeDb({ missing = false, ledger = true, records = startupMigrations.map(filename => ({ filename, checksum })), fail = false } = {}) {
  const calls = [];
  return { calls, async query(text, params) {
    calls.push(text);
    if (text.includes('unnest')) {
      assert.deepEqual(params, [TABLES]);
      if (fail) throw Error('connection error');
      return { rows: TABLES.map((name, i) => ({ name, readable: !missing || i !== 0 })) };
    }
    if (text.includes('IS NOT NULL AS present')) return { rows: [{ present: ledger }] };
    if (text.startsWith('SELECT filename')) return { rows: records };
    return { rows: [] };
  } };
}
test('database preflight uses read-only transaction, normalises CRLF and never applies migrations', async () => {
  const db = fakeDb();
  assert.deepEqual(await inspectDatabase(db, { readFile: () => sql.replace(/\n/g, '\r\n') }), { pending: 0 });
  assert.equal(db.calls[0], 'BEGIN READ ONLY');
  assert.equal(db.calls.at(-1), 'ROLLBACK');
  assert.ok(db.calls.every(x => /^(BEGIN READ ONLY|SET LOCAL|SELECT|ROLLBACK)/.test(x)));
});
test('missing ledger is reported as pending rather than created', async () => {
  const db = fakeDb({ ledger: false });
  assert.deepEqual(await inspectDatabase(db), { pending: startupMigrations.length });
  assert.ok(!db.calls.some(x => x.startsWith('SELECT filename')));
});
test('preflight rejects missing tables, incompatible or unknown migrations and rolls back on failure', async () => {
  for (const overrides of [{ missing: true }, { records: [{ filename: startupMigrations[0], checksum: 'wrong' }] },
    { records: [{ filename: 'future.sql', checksum }] }, { fail: true }]) {
    const db = fakeDb(overrides);
    await assert.rejects(inspectDatabase(db, { readFile: () => sql }));
    assert.equal(db.calls.at(-1), 'ROLLBACK');
  }
});
function response() { return { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; } }; }
test('production readiness is bounded and does not count or expose students', async () => {
  const res = response();
  await healthHandler({ async query(q) { assert.match(q.text, /LIMIT 1/); assert.equal(q.query_timeout, 5000); return { rows: [] }; } }, { production: true })({}, res);
  assert.deepEqual(res.body, { status: 'ok', database: 'connected' });
});
test('development and CI retain the student count contract', async () => {
  const res = response();
  await healthHandler({ async query(q) { assert.match(q, /COUNT/); return { rows: [{ students: '2' }] }; } }, { production: false })({}, res);
  assert.deepEqual(res.body, { status: 'ok', database: 'connected', students: 2 });
});
test('health failures return safe 503 responses without raw database details', async () => {
  for (const production of [true, false]) {
    const res = response(), logs = [];
    await healthHandler({ async query() { throw Error('private credential'); } }, { production }, { error: (...args) => logs.push(args) })({}, res);
    assert.equal(res.code, 503);
    assert.deepEqual(res.body, { status: 'error', database: 'not connected' });
    assert.ok(!JSON.stringify(logs).includes('private credential'));
  }
});
const origin = 'https://market.example';
const headers = { 'content-type': 'application/json', 'cache-control': 'private, no-store',
  'strict-transport-security': 'max-age=31536000', 'content-security-policy': CSP };
const body = { status: 'ok', database: 'connected' };
const reply = (value = body, status = 200, h = headers) => new Response(JSON.stringify(value), { status, headers: h });
test('public health probe uses canonical HTTPS, bounded fetch and no redirects or credentials', async () => {
  await checkDeployment(origin, async (url, options) => {
    assert.equal(url, `${origin}/api/health`); assert.equal(options.redirect, 'manual'); assert.equal(options.credentials, 'omit');
    assert.ok(options.signal instanceof AbortSignal); assert.deepEqual(options.headers, { Accept: 'application/json' });
    return reply();
  });
  for (const value of [undefined, 'http://market.example', `${origin}/`, 'https://user:secret@market.example']) {
    await assert.rejects(checkDeployment(value, () => assert.fail('unexpected fetch')), /HTTPS origin/);
  }
});
test('public probe fails on redirects, database failure, missing headers and development payload', async () => {
  for (const r of [reply(body, 302), reply(body, 503), reply(body, 200, { ...headers, 'cache-control': 'public' }),
    reply(body, 200, { ...headers, 'strict-transport-security': '' }),
    reply(body, 200, { ...headers, 'strict-transport-security': 'max-age=0' }),
    reply(body, 200, { ...headers, 'content-security-policy': "default-src *" }), reply({ ...body, students: 2 }), reply({ status: 'error', database: 'not connected' })]) {
    await assert.rejects(checkDeployment(origin, async () => r));
  }
});
