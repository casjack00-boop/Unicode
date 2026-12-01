'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCiDatabase } = require('../scripts/ci-database');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'unimarket-ci-db-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const temp = path.join(base, 'temp');
  const uploads = path.join(temp, 'unimarket-ci-12345_2', 'uploads');
  fs.mkdirSync(repo);
  fs.mkdirSync(uploads, { recursive: true });
  const calls = [];
  const options = { repo, log: { log() {} }, env: {
    PATH: process.env.PATH, CI: 'true', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_OS: 'Linux', GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '2',
    UNIMARKET_INTEGRATION_MODE: 'ci', NODE_ENV: 'development', UNIMARKET_MAIL_MODE: 'console',
    PORT: '3001', UNIMARKET_TEST_ORIGIN: 'http://127.0.0.1:3001', RUNNER_TEMP: temp,
    UNIMARKET_UPLOAD_DIR: uploads, UNIMARKET_CI_POSTGRES_CONTAINER: 'a'.repeat(64),
    DATABASE_URL: 'postgresql://unimarket_ci:unimarket_ci_only@127.0.0.1:5432/unimarket_ci_12345_2'
  }, spawn(command, args, opts) { calls.push({ command, args, opts }); return { status: 0 }; } };
  return { options, calls };
}

test('CI database provisioning rejects a valid local development target before spawning any process', t => {
  const { options, calls } = fixture(t);
  options.env = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://developer:dummy@localhost:5432/unimarket_stabilisation' };
  assert.throws(() => runCiDatabase(options), /requires hosted CI/);
  assert.equal(calls.length, 0);
});

test('CI database provisioning rejects invalid CI configuration and service identifiers before execution', t => {
  const { options, calls } = fixture(t);
  for (const update of [{ GITHUB_RUN_ID: '54321' }, { PGPASSWORD: 'private' },
    { RUNNER_ENVIRONMENT: 'self-hosted' }, { UNIMARKET_CI_POSTGRES_CONTAINER: '--privileged' },
    { UNIMARKET_CI_POSTGRES_CONTAINER: undefined }]) {
    assert.throws(() => runCiDatabase({ ...options, env: { ...options.env, ...update } }));
  }
  assert.equal(calls.length, 0);
});

test('administrator provisioning is restricted to the service socket and creates a fresh unprivileged role and database', t => {
  const { options, calls } = fixture(t);
  options.env.DOCKER_HOST = 'tcp://untrusted.example:2375';
  runCiDatabase(options);
  assert.equal(calls.length, 3);
  const { command, args, opts } = calls[0];
  assert.equal(command, 'docker');
  assert.deepEqual(args.slice(0, 5), ['--host', 'unix:///var/run/docker.sock', 'exec', '-i', 'a'.repeat(64)]);
  assert.ok(args.includes('ON_ERROR_STOP=1'));
  assert.match(opts.input, /current_user <> 'unimarket_ci_admin'/);
  assert.match(opts.input, /CREATE ROLE unimarket_ci LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS/);
  assert.match(opts.input, /CREATE DATABASE "unimarket_ci_12345_2" OWNER unimarket_ci/);
  assert.doesNotMatch(opts.input, /\bDROP\b|IF NOT EXISTS/);
  assert.equal(opts.env.DOCKER_HOST, undefined);
  assert.equal(opts.env.PGPASSWORD, undefined);
});

test('schema and SQL integration use guarded psql sessions and require empty fixture tables', t => {
  const { options, calls } = fixture(t);
  runCiDatabase(options);
  for (const call of calls.slice(1)) {
    assert.equal(call.command, 'psql');
    assert.deepEqual(call.args.slice(0, 12), ['-X', '-w', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '5432', '-U', 'unimarket_ci', '-d', 'unimarket_ci_12345_2']);
    assert.match(call.args[13], /current_database\(\) <> 'unimarket_ci_12345_2'/);
    assert.match(call.args[13], /rolsuper OR rolcreatedb OR rolcreaterole/);
    assert.match(call.args.at(-1), /Unexpected persisted data/);
    assert.equal(call.opts.env.PGPASSWORD, 'unimarket_ci_only');
    assert.equal(call.opts.env.DATABASE_URL, undefined);
  }
  assert.equal(calls[1].args[calls[1].args.indexOf('-f') + 1], 'db/setup.sql');
  assert.equal(calls[2].args[calls[2].args.indexOf('-f') + 1], 'test/database.integration.sql');
  assert.match(calls[2].args[15], /Unexpected persisted data/);
});

test('each failed command stops the remaining stages, including signal and spawn errors', t => {
  const { options } = fixture(t);
  for (const failure of [{ status: 3 }, { status: null, signal: 'SIGTERM' }, { error: new Error('missing binary') }]) {
    for (let stopAt = 1; stopAt <= 3; stopAt++) {
      let count = 0;
      assert.throws(() => runCiDatabase({ ...options, spawn() { return ++count === stopAt ? failure : { status: 0 }; } }), /failed/);
      assert.equal(count, stopAt);
    }
  }
});
