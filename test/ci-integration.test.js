'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const { runCiIntegration, checks } = require('../scripts/ci-integration');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'unimarket-ci-live-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const temp = path.join(base, 'temp');
  const uploads = path.join(temp, 'unimarket-ci-12345_2', 'uploads');
  fs.mkdirSync(repo);
  fs.mkdirSync(uploads, { recursive: true });
  const calls = [], kills = [], requests = [], children = [];
  const behaviour = {};
  const options = { repo, log: { log() {}, error() {} }, time: { startup: 50, health: 50, check: 50, shutdown: 30, force: 30 }, env: {
    PATH: process.env.PATH, CI: 'true', GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_OS: 'Linux', GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '2',
    UNIMARKET_INTEGRATION_MODE: 'ci', NODE_ENV: 'development', UNIMARKET_MAIL_MODE: 'console',
    PORT: '3001', UNIMARKET_TEST_ORIGIN: 'http://127.0.0.1:3001', RUNNER_TEMP: temp,
    UNIMARKET_UPLOAD_DIR: uploads, DATABASE_URL: 'postgresql://unimarket_ci:unimarket_ci_only@127.0.0.1:5432/unimarket_ci_12345_2',
    PRIVATE_TOKEN: 'must not reach child', NODE_OPTIONS: '--require=untrusted'
  }, launch(command, args, opts) {
    const name = path.basename(args[0]);
    const child = new EventEmitter();
    calls.push({ command, name, opts }); children.push(child);
    child.kill = signal => {
      kills.push([name, signal]);
      if (signal === 'SIGTERM' && behaviour.ignoreTerm === name) return true;
      queueMicrotask(() => child.emit('exit', signal === 'SIGTERM' && name === 'index.js' ? 0 : null,
        signal === 'SIGTERM' && name === 'index.js' ? null : signal));
      return true;
    };
    queueMicrotask(() => {
      if (name === 'index.js') {
        if (behaviour.serverFail) child.emit('exit', 1, null);
        else if (!behaviour.noReady) child.emit('message', { type: 'unimarket-ci-ready' });
      } else if (behaviour.crashAt === name) children[0].emit('exit', 1, null);
      else if (behaviour.cancelAt === name) behaviour.controller.abort();
      else if (behaviour.hangAt !== name) child.emit('exit', behaviour.failAt === name ? 1 : 0, null);
    });
    return child;
  }, async fetcher(url, opts) {
    requests.push({ url, opts });
    return { status: behaviour.status || 200, json: async () => ({ status: 'ok', database: 'connected', students: behaviour.students || 0 }) };
  } };
  return { options, calls, kills, requests, behaviour, uploads };
}

test('orchestration rejects local and invalid CI targets without starting a child or HTTP request', async t => {
  const { options, calls, requests } = fixture(t);
  await assert.rejects(runCiIntegration({ ...options, env: { NODE_ENV: 'development', UNIMARKET_MAIL_MODE: 'console',
    DATABASE_URL: 'postgresql://developer:dummy@localhost:5432/unimarket_stabilisation' } }), /requires hosted CI/);
  await assert.rejects(runCiIntegration({ ...options, env: { ...options.env, GITHUB_RUN_ID: '54321' } }), /Integration refused/);
  assert.equal(calls.length, 0); assert.equal(requests.length, 0);
});

test('owned readiness precedes health and all seven checks run sequentially with a minimal environment', async t => {
  const { options, calls, kills, requests } = fixture(t);
  await runCiIntegration(options);
  assert.deepEqual(calls.map(c => c.name), ['index.js', ...checks]);
  assert.deepEqual(calls[0].opts.stdio, ['ignore', 'inherit', 'inherit', 'ipc']);
  for (const call of calls) {
    assert.equal(call.opts.env.DATABASE_URL, options.env.DATABASE_URL);
    assert.equal(call.opts.env.PRIVATE_TOKEN, undefined); assert.equal(call.opts.env.NODE_OPTIONS, undefined);
  }
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => r.url === 'http://127.0.0.1:3001/api/health' && r.opts.redirect === 'manual'));
  assert.deepEqual(kills, [['index.js', 'SIGTERM']]);
});

test('startup failure or absent IPC readiness cannot accept even a healthy unrelated listener', async t => {
  for (const setting of ['serverFail', 'noReady']) {
    const { options, calls, requests, behaviour } = fixture(t);
    behaviour[setting] = true;
    await assert.rejects(runCiIntegration(options), /exited unexpectedly|readiness timed out/);
    assert.equal(calls.length, 1); assert.equal(requests.length, 0);
  }
});

test('invalid health status or nonempty database stops before fixture checks', async t => {
  for (const update of [{ status: 503 }, { students: 2 }]) {
    const { options, calls, kills, behaviour } = fixture(t);
    Object.assign(behaviour, update);
    await assert.rejects(runCiIntegration(options), /health endpoint/);
    assert.equal(calls.length, 1); assert.deepEqual(kills, [['index.js', 'SIGTERM']]);
  }
});

test('a failed check stops later checks and gracefully terminates the owned server', async t => {
  const { options, calls, kills, behaviour } = fixture(t);
  behaviour.failAt = checks[1];
  await assert.rejects(runCiIntegration(options), /http-hardening-check.js failed/);
  assert.deepEqual(calls.map(c => c.name), ['index.js', ...checks.slice(0, 2)]);
  assert.deepEqual(kills, [['index.js', 'SIGTERM']]);
});

test('server exit, check timeout and cancellation stop the active child and never advance', async t => {
  for (const setting of ['crashAt', 'hangAt', 'cancelAt']) {
    const { options, calls, kills, behaviour } = fixture(t);
    behaviour[setting] = checks[0];
    behaviour.controller = new AbortController();
    await assert.rejects(runCiIntegration({ ...options, signal: behaviour.controller.signal }), /exited unexpectedly|timed out|interrupted/);
    assert.equal(calls.length, 2);
    assert.ok(kills.some(([name, signal]) => name === checks[0] && signal === 'SIGTERM'));
    if (setting !== 'crashAt') assert.ok(kills.some(([name]) => name === 'index.js'));
  }
});

test('forced server termination fails the integration job', async t => {
  const { options, kills, behaviour } = fixture(t);
  behaviour.ignoreTerm = 'index.js';
  await assert.rejects(runCiIntegration(options), /forced termination/);
  assert.deepEqual(kills, [['index.js', 'SIGTERM'], ['index.js', 'SIGKILL']]);
});

test('residual upload fixtures fail the integration job without deleting files', async t => {
  const { options, uploads, kills } = fixture(t);
  const file = path.join(uploads, 'leftover.webp'); fs.writeFileSync(file, 'fixture');
  await assert.rejects(runCiIntegration(options), /fixture uploads remain/);
  assert.ok(fs.existsSync(file)); assert.deepEqual(kills, [['index.js', 'SIGTERM']]);
});

test('actual CI server entry rejects invalid environment before loading dependencies or dotenv', () => {
  const repo = path.resolve(__dirname, '..');
  const result = spawnSync(process.execPath, [path.join(repo, 'server/index.js')], {
    cwd: repo, env: { ...process.env, UNIMARKET_INTEGRATION_MODE: 'ci', NODE_ENV: 'production' }, encoding: 'utf8', timeout: 5000
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid CI server configuration/);
  assert.doesNotMatch(result.stderr, /Cannot find module/);
});
