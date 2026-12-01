'use strict';
// Guard fixture checks before opening a connection. CI flags are safeguards
// against accidental targeting, not a security boundary against arbitrary code.
const fs = require('node:fs');
const path = require('node:path');

const LOCAL_DATABASE = 'unimarket_stabilisation';
const LOCAL_ORIGIN = 'http://localhost:3001';
const CI_ORIGIN = 'http://127.0.0.1:3001';
const CI_USER = 'unimarket_ci';
// Public test-only credential for the disposable service, never a real secret.
const CI_PASSWORD = 'unimarket_ci_only';
const root = path.resolve(__dirname, '..');
const fail = message => { throw new Error(`Integration refused: ${message}.`); };

function ciRequested(env) {
  return env.UNIMARKET_INTEGRATION_MODE !== undefined ||
    env.GITHUB_ACTIONS !== undefined || env.CI !== undefined;
}

function checkNoDotenv(directory) {
  try { fs.lstatSync(path.join(directory, '.env')); }
  catch (error) { if (error.code === 'ENOENT') return; fail('cannot inspect dotenv configuration'); }
  fail('CI must not contain a .env file');
}

function validateIntegrationEnvironment(env, { http = false, repo = root, cwd = process.cwd() } = {}) {
  if (env.NODE_ENV !== 'development') fail('development mode required');
  const ci = ciRequested(env);
  if ((http || ci) && env.UNIMARKET_MAIL_MODE !== 'console') fail('console mail mode required');
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { fail('valid DATABASE_URL required'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !url.username || url.search || url.hash) fail('explicit loopback PostgreSQL URL required');

  if (!ci) {
    if (url.pathname !== `/${LOCAL_DATABASE}`) fail('local stabilisation database required');
    // The fixture scripts retain their original fixed local HTTP target.
    return Object.freeze({ ci: false, database: LOCAL_DATABASE, origin: LOCAL_ORIGIN });
  }

  if (env.UNIMARKET_INTEGRATION_MODE !== 'ci' || env.CI !== 'true' ||
      env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      env.RUNNER_OS !== 'Linux') fail('explicit GitHub-hosted Linux CI required');
  if (!/^[1-9][0-9]{0,19}$/.test(env.GITHUB_RUN_ID || '') ||
      !/^[1-9][0-9]{0,9}$/.test(env.GITHUB_RUN_ATTEMPT || '')) fail('valid workflow run identity required');
  const suffix = `${env.GITHUB_RUN_ID}_${env.GITHUB_RUN_ATTEMPT}`;
  const database = `unimarket_ci_${suffix}`;
  // Compare the complete URI to reject query overrides, encoded aliases and
  // accidental use of personal credentials. The role is provisioned in Q3.2.
  if (env.DATABASE_URL !== `postgresql://${CI_USER}:${CI_PASSWORD}@127.0.0.1:5432/${database}`) {
    fail('run-specific disposable PostgreSQL URL required');
  }
  if (env.PORT !== '3001' || env.UNIMARKET_TEST_ORIGIN !== CI_ORIGIN) fail('fixed CI loopback origin required');
  if (Object.keys(env).some(key => /^PG/i.test(key) || /^DOTENV_CONFIG_/i.test(key))) {
    fail('CI must not inherit PostgreSQL or dotenv overrides');
  }
  if (['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'RESEND_API_KEY', 'UNIMARKET_MAIL_FROM',
    'UNIMARKET_PUBLIC_ORIGIN', 'UNIMARKET_PROXY_MODE', 'UNIMARKET_CODE_SECRET'].some(key => env[key] !== undefined)) {
    fail('CI must not inherit production mail, proxy or code-secret configuration');
  }
  checkNoDotenv(repo);
  checkNoDotenv(cwd);
  if (!env.RUNNER_TEMP || !path.isAbsolute(env.RUNNER_TEMP)) fail('absolute runner temporary directory required');
  const uploads = path.join(env.RUNNER_TEMP, `unimarket-ci-${suffix}`, 'uploads');
  if (env.UNIMARKET_UPLOAD_DIR !== uploads) fail('run-specific temporary upload directory required');
  try {
    const temp = fs.realpathSync(env.RUNNER_TEMP);
    const realUploads = fs.realpathSync(uploads);
    const realRepo = fs.realpathSync(repo);
    const inside = (parent, child) => {
      const relative = path.relative(parent, child);
      return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
    };
    if (inside(realRepo, realUploads) || inside(realUploads, realRepo) ||
        realUploads !== path.join(temp, `unimarket-ci-${suffix}`, 'uploads') ||
        fs.lstatSync(path.dirname(uploads)).isSymbolicLink() ||
        fs.lstatSync(uploads).isSymbolicLink() || !fs.statSync(uploads).isDirectory()) {
      throw new Error('unsafe uploads');
    }
    fs.accessSync(uploads, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
  } catch { fail('existing writable non-symlink CI upload directory required'); }
  return Object.freeze({ ci: true, database, origin: CI_ORIGIN });
}

function loadIntegrationEnvironment(options, env = process.env, loadDotenv = () => require('dotenv').config({ quiet: true })) {
  // Do not read a developer's .env even when a CI configuration is invalid.
  if (!ciRequested(env)) {
    loadDotenv();
    if (ciRequested(env)) fail('CI cannot be enabled through dotenv');
  }
  return validateIntegrationEnvironment(env, options);
}

async function verifyIntegrationDatabase(connection, config) {
  const { rows } = await connection.query('SELECT current_database() AS name, current_user AS username');
  if (rows.length !== 1 || rows[0].name !== config.database || (config.ci && rows[0].username !== CI_USER)) {
    fail('connected database or role does not match the approved target');
  }
}

module.exports = { validateIntegrationEnvironment, loadIntegrationEnvironment, verifyIntegrationDatabase };
