'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { validateIntegrationEnvironment } = require('./integration-environment');
const root = path.resolve(__dirname, '..');
const checks = Object.freeze([
  'smoke-api.js', 'http-hardening-check.js', 'auth-limits-check.js',
  'roommate-messaging-check.js', 'migration-check.js', 'auth-maintenance-check.js',
  'security-regression-check.js'
]);
const limits = { startup: 150000, health: 10000, check: 120000, shutdown: 20000, force: 5000 };

// Only the disposable configuration crosses the process boundary.
function childEnvironment(env) {
  const keys = ['PATH', 'CI', 'GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_OS',
    'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'RUNNER_TEMP', 'UNIMARKET_INTEGRATION_MODE',
    'NODE_ENV', 'UNIMARKET_MAIL_MODE', 'PORT', 'UNIMARKET_TEST_ORIGIN', 'DATABASE_URL', 'UNIMARKET_UPLOAD_DIR'];
  return { ...Object.fromEntries(keys.map(key => [key, env[key]]).filter(([, value]) => value !== undefined)),
    HOME: env.RUNNER_TEMP, LANG: 'C.UTF-8' };
}

function observe(child) {
  const state = { child, done: false };
  state.result = new Promise(resolve => {
    const finish = result => { if (!state.done) { state.done = true; resolve(result); } };
    child.once('error', () => finish({ code: null, error: true }));
    child.once('exit', (code, signal) => finish({ code, signal }));
  });
  return state;
}

async function bounded(promise, ms, label, signal, server) {
  let timer, abort;
  try {
    const competitors = [promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out.`)), ms);
    })];
    if (signal) competitors.push(new Promise((_, reject) => {
      abort = () => reject(new Error('CI integration interrupted.'));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    }));
    if (server) competitors.push(server.result.then(() => { throw new Error('CI server exited unexpectedly.'); }));
    return await Promise.race(competitors);
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
  }
}

async function stop(state, time) {
  if (state.done) return state.result;
  state.child.kill('SIGTERM');
  try { return await bounded(state.result, time.shutdown, 'Graceful shutdown'); }
  catch {
    state.child.kill('SIGKILL');
    await bounded(state.result, time.force, 'Forced shutdown');
    throw new Error('CI child required forced termination.');
  }
}

async function runCiIntegration({ env = process.env, repo = root, launch = spawn,
  fetcher = globalThis.fetch, signal, log = console, time = limits } = {}) {
  const config = validateIntegrationEnvironment(env, { http: true, repo, cwd: repo });
  if (!config.ci) throw new Error('Live orchestration requires hosted CI.');
  if (signal?.aborted) throw new Error('CI integration interrupted.');
  const childEnv = childEnvironment(env);
  const start = (file, ipc = false) => observe(launch(process.execPath, [path.join(repo, file)], {
    cwd: repo, env: childEnv, stdio: ipc ? ['ignore', 'inherit', 'inherit', 'ipc'] : ['ignore', 'inherit', 'inherit'],
    windowsHide: true
  }));
  let server, active, failure;
  async function health() {
    const response = await fetcher(`${config.origin}/api/health`, {
      redirect: 'manual', signal: AbortSignal.timeout(time.health)
    });
    if (response.status !== 200) throw new Error('CI health endpoint returned an unexpected status.');
    const body = await response.json();
    if (body.status !== 'ok' || body.database !== 'connected' || body.students !== 0) {
      throw new Error('CI health endpoint must report a connected empty database.');
    }
  }
  try {
    server = start('server/index.js', true);
    const ready = new Promise(resolve => {
      server.child.on('message', message => {
        if (message?.type === 'unimarket-ci-ready') resolve();
      });
    });
    // Do not poll an unowned port: only our child can provide the IPC signal.
    await bounded(ready, time.startup, 'CI server readiness', signal, server);
    await bounded(health(), time.health, 'CI health', signal, server);
    log.log('CI live integration: owned server ready; database connected and empty.');
    for (const check of checks) {
      if (server.done || signal?.aborted) throw new Error('CI server exited or integration interrupted.');
      log.log(`CI live integration: ${check}`);
      active = start(path.join('scripts', check));
      const result = await bounded(active.result, time.check, check, signal, server);
      active = undefined;
      if (result.code !== 0) throw new Error(`${check} failed.`);
    }
    await bounded(health(), time.health, 'Final CI health', signal, server);
    if (fs.readdirSync(env.UNIMARKET_UPLOAD_DIR).length !== 0) throw new Error('CI fixture uploads remain.');
    if (server.done) throw new Error('CI server exited unexpectedly.');
  } catch (error) { failure = error; }
  finally {
    // Stop only processes we created, never an arbitrary listener or PID.
    for (const state of [active, server]) {
      if (!state) continue;
      try {
        const result = await stop(state, time);
        if (state === server && (result.code !== 0 || result.signal)) throw new Error('CI server did not shut down cleanly.');
      } catch (error) { if (!failure) failure = error; else log.error('CI child cleanup failed.'); }
    }
  }
  if (failure) throw failure;
  if (signal?.aborted) throw new Error('CI integration interrupted.');
  log.log('CI live integration: all seven scripts passed; no users or uploads remain; server stopped.');
}

if (require.main === module) {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  runCiIntegration({ signal: controller.signal }).catch(error => {
    console.error(`CI live integration failed: ${error.message}`);
    process.exitCode = 1;
  }).finally(() => {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  });
}
module.exports = { runCiIntegration, checks };
