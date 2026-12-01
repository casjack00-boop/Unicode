'use strict';
// This entry point is deliberately CI-only. Never provision against a local
// developer's PostgreSQL server, even if their normal integration guard passes.
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateIntegrationEnvironment } = require('./integration-environment');
const root = path.resolve(__dirname, '..');

function runCiDatabase({ env = process.env, repo = root, spawn = spawnSync, log = console } = {}) {
  // Do not load dotenv. Validate before spawning Docker or PostgreSQL clients.
  const config = validateIntegrationEnvironment(env, { repo, cwd: repo });
  if (!config.ci) throw new Error('Database provisioning requires hosted CI.');
  const container = env.UNIMARKET_CI_POSTGRES_CONTAINER;
  if (!/^[a-f0-9]{64}$/.test(container || '')) throw new Error('Missing valid PostgreSQL service container ID.');

  // Child processes cannot inherit libpq, Docker context or credential overrides.
  const childEnv = { PATH: env.PATH, HOME: env.RUNNER_TEMP, LANG: 'C.UTF-8' };
  function execute(command, args, stage, options = {}) {
    log.log(`CI database: ${stage}`);
    const result = spawn(command, args, {
      cwd: repo, env: childEnv, stdio: ['ignore', 'inherit', 'inherit'], timeout: 180000, ...options
    });
    if (result.error || result.status !== 0) throw new Error(`${stage} failed.`);
  }

  // Use the service container's own local socket for administrative operations.
  // No host PostgreSQL administrator connection, DROP, or existing-role reuse.
  // The database name has already been restricted to decimal run identifiers.
  const database = config.database;
  const provision = `DO $ci$ BEGIN
    IF current_database() <> 'postgres' OR current_user <> 'unimarket_ci_admin' THEN
      RAISE EXCEPTION 'Unexpected service administrator identity';
    END IF;
  END $ci$;
  CREATE ROLE unimarket_ci LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD 'unimarket_ci_only';
  CREATE DATABASE "${database}" OWNER unimarket_ci;
  REVOKE CONNECT ON DATABASE "${database}" FROM PUBLIC;`;
  execute('docker', ['--host', 'unix:///var/run/docker.sock', 'exec', '-i', container,
    'psql', '-X', '-w', '-v', 'ON_ERROR_STOP=1', '-U', 'unimarket_ci_admin', '-d', 'postgres'],
  'provision disposable role and database', { input: provision, stdio: ['pipe', 'inherit', 'inherit'] });

  // Verify the actual connected identity on the same psql session before any
  // schema or fixture SQL. Use the exact TCP endpoint the application will use.
  const identity = `DO $ci$ BEGIN
    IF current_database() <> '${database}' OR current_user <> 'unimarket_ci'
      OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user
        AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)) THEN
      RAISE EXCEPTION 'Unexpected CI database or role';
    END IF;
  END $ci$;`;
  const psqlArgs = ['-X', '-w', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '5432',
    '-U', 'unimarket_ci', '-d', database, '-c', identity];
  const psqlEnv = { ...childEnv, PGPASSWORD: 'unimarket_ci_only', PGCONNECT_TIMEOUT: '5' };
  const empty = `DO $ci$ DECLARE tbl record; populated boolean; BEGIN
    FOR tbl IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname='public' LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I)', tbl.schemaname, tbl.tablename) INTO populated;
      IF populated THEN RAISE EXCEPTION 'Unexpected persisted data in %', tbl.tablename; END IF;
    END LOOP;
  END $ci$;`;
  execute('psql', [...psqlArgs, '-f', 'db/setup.sql', '-c', empty],
    'install fresh schema', { env: psqlEnv });
  execute('psql', [...psqlArgs, '-c', empty, '-f', 'test/database.integration.sql', '-c', empty],
    'run consolidated SQL integration and verify fixture rollback', { env: psqlEnv });
  log.log('CI database: schema and SQL integration passed; no fixture rows remain.');
}

if (require.main === module) {
  try { runCiDatabase(); }
  catch (error) { console.error(`CI database refused or failed: ${error.message}`); process.exitCode = 1; }
}
module.exports = { runCiDatabase };
