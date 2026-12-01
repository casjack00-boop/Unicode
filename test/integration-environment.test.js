'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateIntegrationEnvironment: validate, loadIntegrationEnvironment: load,
  verifyIntegrationDatabase: verify } = require('../scripts/integration-environment');
const local = {
  NODE_ENV: 'development', UNIMARKET_MAIL_MODE: 'console',
  DATABASE_URL: 'postgresql://developer:dummy@localhost:5432/unimarket_stabilisation'
};

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'unimarket-ci-guard-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const repo = path.join(temp, 'repo');
  const runner = path.join(temp, 'runner');
  const uploads = path.join(runner, 'unimarket-ci-12345_2', 'uploads');
  fs.mkdirSync(repo);
  fs.mkdirSync(uploads, { recursive: true });
  return { options: { http: true, repo, cwd: repo }, env: {
    CI: 'true', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '2', UNIMARKET_INTEGRATION_MODE: 'ci',
    NODE_ENV: 'development', UNIMARKET_MAIL_MODE: 'console', PORT: '3001',
    DATABASE_URL: 'postgresql://unimarket_ci:unimarket_ci_only@127.0.0.1:5432/unimarket_ci_12345_2',
    UNIMARKET_TEST_ORIGIN: 'http://127.0.0.1:3001', RUNNER_TEMP: runner, UNIMARKET_UPLOAD_DIR: uploads
  } };
}

function rejects(env, options, pattern = /Integration refused:/) {
  assert.throws(() => validate(env, options), pattern);
}

test('local stabilisation retains its fixed HTTP origin and loopback variants', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.deepEqual(validate({ ...local, DATABASE_URL: local.DATABASE_URL.replace('localhost', host),
      UNIMARKET_TEST_ORIGIN: 'http://localhost:3000' }, { http: true }), {
      ci: false, database: 'unimarket_stabilisation', origin: 'http://localhost:3001'
    });
  }
});

test('local fixtures require development and explicit console mail for HTTP checks', () => {
  for (const mode of ['production', 'test', undefined]) rejects({ ...local, NODE_ENV: mode }, { http: true });
  for (const mode of ['email', undefined]) rejects({ ...local, UNIMARKET_MAIL_MODE: mode }, { http: true });
  // Database-only checks previously did not require email configuration.
  assert.equal(validate({ ...local, UNIMARKET_MAIL_MODE: undefined }).ci, false);
});

test('local guard rejects wrong databases, remote hosts, protocols and connection overrides', () => {
  for (const url of [undefined, 'not a URL', local.DATABASE_URL.replace('localhost', 'remote.example'),
    local.DATABASE_URL.replace('unimarket_stabilisation', 'unimarket_dev'),
    local.DATABASE_URL.replace('unimarket_stabilisation', 'unimarket_ci_12345_2'),
    local.DATABASE_URL.replace('postgresql:', 'http:'), local.DATABASE_URL + '?host=remote.example',
    local.DATABASE_URL + '#fragment', 'postgresql://localhost/unimarket_stabilisation']) {
    rejects({ ...local, DATABASE_URL: url });
  }
});

test('CI flags alone cannot authorise a local or disposable database', t => {
  const { env, options } = fixture(t);
  for (const flags of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }, { UNIMARKET_INTEGRATION_MODE: 'ci' }]) {
    rejects({ ...local, ...flags }, options);
    rejects({ ...local, DATABASE_URL: env.DATABASE_URL, ...flags }, options);
  }
});

test('complete hosted CI configuration resolves to the current run and attempt', t => {
  const { env, options } = fixture(t);
  assert.deepEqual(validate(env, options), { ci: true, database: 'unimarket_ci_12345_2', origin: 'http://127.0.0.1:3001' });
  assert.equal(validate(env, { ...options, http: false }).ci, true);
});

test('CI rejects missing markers, self-hosted runners and malformed run identities', t => {
  const { env, options } = fixture(t);
  for (const [key, value] of Object.entries({ CI: 'false', GITHUB_ACTIONS: undefined,
    UNIMARKET_INTEGRATION_MODE: undefined, RUNNER_ENVIRONMENT: 'self-hosted', RUNNER_OS: 'Windows',
    GITHUB_RUN_ID: '123;DROP', GITHUB_RUN_ATTEMPT: '0' })) rejects({ ...env, [key]: value }, options);
  rejects({ ...env, GITHUB_RUN_ATTEMPT: '3' }, options);
});

test('CI rejects personal, remote, wrong-run and altered PostgreSQL connection URIs', t => {
  const { env, options } = fixture(t);
  for (const url of [local.DATABASE_URL, env.DATABASE_URL.replace('127.0.0.1', 'localhost'),
    env.DATABASE_URL.replace('127.0.0.1', 'remote.example'), env.DATABASE_URL.replace('5432', '5433'),
    env.DATABASE_URL.replace('12345_2', '12345_1'), env.DATABASE_URL.replace('unimarket_ci:', 'personal:'),
    env.DATABASE_URL.replace('unimarket_ci_only', 'private-password'), env.DATABASE_URL + '?sslmode=require']) {
    rejects({ ...env, DATABASE_URL: url }, options);
  }
});

test('CI rejects production mode, non-console delivery and every noncanonical HTTP target', t => {
  const { env, options } = fixture(t);
  rejects({ ...env, NODE_ENV: 'production' }, options);
  rejects({ ...env, UNIMARKET_MAIL_MODE: 'email' }, { ...options, http: false });
  rejects({ ...env, PORT: '3000' }, options);
  for (const origin of [undefined, 'http://localhost:3001', 'http://127.0.0.1:3000',
    'https://127.0.0.1:3001', 'http://127.0.0.1:3001/', 'https://example.invalid']) {
    rejects({ ...env, UNIMARKET_TEST_ORIGIN: origin }, options);
  }
});

test('CI rejects inherited PostgreSQL, dotenv and production credential variables without printing values', t => {
  const { env, options } = fixture(t);
  for (const key of ['PGHOST', 'PGOPTIONS', 'PGPASSWORD', 'DOTENV_CONFIG_PATH', 'GMAIL_USER',
    'GMAIL_APP_PASSWORD', 'RESEND_API_KEY', 'UNIMARKET_MAIL_FROM', 'UNIMARKET_PROXY_MODE',
    'UNIMARKET_PUBLIC_ORIGIN', 'UNIMARKET_CODE_SECRET']) {
    assert.throws(() => validate({ ...env, [key]: 'private-value' }, options), error =>
      error.message.startsWith('Integration refused:') && !error.message.includes('private-value'));
  }
});

test('CI refuses dotenv files and never invokes the dotenv loader, including on invalid CI', t => {
  const { env, options } = fixture(t);
  const forbidden = () => assert.fail('CI must not load dotenv');
  assert.equal(load(options, env, forbidden).ci, true);
  assert.throws(() => load(options, { ...env, CI: 'false' }, forbidden), /Integration refused:/);
  fs.writeFileSync(path.join(options.repo, '.env'), 'SECRET=private-value');
  assert.throws(() => load(options, env, forbidden), /must not contain a .env/);
});

test('local dotenv is loaded before validation but cannot switch the script into CI', () => {
  const env = {};
  assert.equal(load({ http: true }, env, () => Object.assign(env, local)).ci, false);
  const other = {};
  assert.throws(() => load({}, other, () => Object.assign(other, local, { CI: 'true' })), /cannot be enabled through dotenv/);
});

test('CI requires the exact existing run-specific upload directory', t => {
  const { env, options } = fixture(t);
  for (const dir of [undefined, options.repo, path.dirname(env.UNIMARKET_UPLOAD_DIR), 'uploads']) {
    rejects({ ...env, UNIMARKET_UPLOAD_DIR: dir }, options);
  }
  const insideRepo = path.join(options.repo, 'unimarket-ci-12345_2', 'uploads');
  fs.mkdirSync(insideRepo, { recursive: true });
  rejects({ ...env, RUNNER_TEMP: options.repo, UNIMARKET_UPLOAD_DIR: insideRepo }, options);
  fs.rmdirSync(env.UNIMARKET_UPLOAD_DIR);
  rejects(env, options);
  fs.writeFileSync(env.UNIMARKET_UPLOAD_DIR, 'not a directory');
  rejects(env, options);
});

test('CI rejects upload directory symlinks and symlinked run parents', t => {
  const { env, options } = fixture(t);
  const run = path.dirname(env.UNIMARKET_UPLOAD_DIR);
  fs.rmdirSync(env.UNIMARKET_UPLOAD_DIR);
  fs.symlinkSync(options.repo, env.UNIMARKET_UPLOAD_DIR, process.platform === 'win32' ? 'junction' : 'dir');
  rejects(env, options);
  fs.unlinkSync(env.UNIMARKET_UPLOAD_DIR);
  fs.rmdirSync(run);
  fs.mkdirSync(path.join(options.repo, 'uploads'));
  fs.symlinkSync(options.repo, run, process.platform === 'win32' ? 'junction' : 'dir');
  rejects(env, options);
});

test('connected database identity is verified with a read-only query, including CI role', t => {
  const { env, options } = fixture(t);
  const config = validate(env, options);
  const connection = (name, username) => ({ query: async sql => {
    assert.equal(sql, 'SELECT current_database() AS name, current_user AS username');
    return { rows: [{ name, username }] };
  } });
  return (async () => {
    await verify(connection(config.database, 'unimarket_ci'), config);
    await assert.rejects(verify(connection('unimarket_stabilisation', 'unimarket_ci'), config), /does not match/);
    await assert.rejects(verify(connection(config.database, 'postgres'), config), /does not match/);
    await verify(connection('unimarket_stabilisation', 'developer'), validate(local));
    await assert.rejects(verify(connection('unimarket_dev', 'developer'), validate(local)), /does not match/);
  })();
});

test('all five database scripts refuse invalid CI before loading the pool or creating fixtures', () => {
  const root = path.resolve(__dirname, '..');
  for (const script of ['auth-limits-check', 'auth-maintenance-check', 'migration-check',
    'roommate-messaging-check', 'security-regression-check']) {
    const entry = path.join(root, 'scripts', script + '.js');
    // A module-loading trap makes accidental database initialisation fail even
    // on developer machines with pg installed and a valid private .env.
    const bootstrap = `const Module = require('node:module'); const original = Module._load;
      Module._load = function(id, ...args) {
        if (id === '../server/db' || id === 'pg' || id === 'dotenv') throw new Error('UNSAFE MODULE LOAD');
        return original.call(this, id, ...args);
      }; require(${JSON.stringify(entry)});`;
    const result = spawnSync(process.execPath, ['-e', bootstrap], { cwd: root, encoding: 'utf8', timeout: 5000,
      env: { ...process.env, ...local, CI: 'true', GITHUB_ACTIONS: 'false' } });
    assert.ifError(result.error);
    assert.equal(result.status, 1, script);
    assert.match(result.stderr, /Integration refused:/, script);
    assert.doesNotMatch(result.stderr, /UNSAFE MODULE LOAD/, script);
  }
});

test('all five scripts stop at a mismatched connected database without mutation or cleanup writes', () => {
  const root = path.resolve(__dirname, '..');
  // Simulate local settings without reading .env or connecting to PostgreSQL.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(CI|GITHUB_ACTIONS|UNIMARKET_INTEGRATION_MODE)$/i.test(key)));
  for (const script of ['auth-limits-check', 'auth-maintenance-check', 'migration-check',
    'roommate-messaging-check', 'security-regression-check']) {
    const entry = path.join(root, 'scripts', script + '.js');
    const bootstrap = `const Module = require('node:module'); const original = Module._load;
      const query = async sql => {
        if (sql !== 'SELECT current_database() AS name, current_user AS username') {
          console.error('UNSAFE QUERY'); throw new Error('UNSAFE QUERY');
        }
        console.log('Identity checked'); return {rows:[{name:'unimarket_dev',username:'developer'}]};
      };
      globalThis.fetch = async () => { console.error('UNSAFE HTTP'); throw new Error('UNSAFE HTTP'); };
      const pool = {query, connect: async () => ({query, release: () => {}}), end: async () => console.log('Pool closed')};
      Module._load = function(id, ...args) {
        if (id === 'dotenv') return {config: () => ({})};
        if (id === '../server/db') return pool;
        if (id === 'pg') throw new Error('UNSAFE MODULE LOAD');
        return original.call(this, id, ...args);
      }; require(${JSON.stringify(entry)});`;
    const result = spawnSync(process.execPath, ['-e', bootstrap], { cwd: root, encoding: 'utf8', timeout: 5000,
      env: { ...env, ...local } });
    assert.ifError(result.error);
    assert.equal(result.status, 1, script);
    assert.match(result.stdout, /Identity checked/, script);
    assert.match(result.stdout, /Pool closed/, script);
    assert.match(result.stderr, /does not match the approved target/, script);
    assert.doesNotMatch(result.stderr, /UNSAFE/, script);
  }
});
