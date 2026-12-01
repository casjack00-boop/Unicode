const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { configureHttpServer } = require('./http-security');

// Only reviewed, transaction-compatible incremental migrations belong here.
// db/setup.sql remains the prerequisite for a fresh database.
const startupMigrations = ['roommate-messaging.sql', 'sample-data-fixes.sql'];
const migrationLock = 1849734521;

async function runStartupMigrations(pool, { readFile = fs.readFile } = {}) {
  let stage = 'initialisation';
  let client;
  let transaction = false;
  let discard;
  try {
    // Read and hash before opening the transaction; normalise Windows line endings.
    const migrations = [];
    for (const file of startupMigrations) {
      stage = file;
      const sql = (await readFile(path.join(__dirname, '..', 'db', file), 'utf8')).replace(/\r\n/g, '\n');
      migrations.push({ file, sql, checksum: createHash('sha256').update(sql).digest('hex') });
    }
    stage = 'ledger';
    client = await pool.connect();
    await client.query('BEGIN');
    transaction = true;
    // Serialize startup across processes on this database. The lock is released
    // automatically on commit, rollback or connection loss.
    await client.query("SET LOCAL lock_timeout = '30s'");
    await client.query("SET LOCAL statement_timeout = '120s'");
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [migrationLock]);
    await client.query(`CREATE TABLE IF NOT EXISTS public.unimarket_schema_migrations (
      filename TEXT PRIMARY KEY,
      checksum TEXT NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    for (const { file, sql, checksum } of migrations) {
      stage = file;
      const { rows } = await client.query('SELECT checksum FROM public.unimarket_schema_migrations WHERE filename=$1', [file]);
      if (rows.length) {
        if (rows[0].checksum !== checksum) {
          const error = new Error('Recorded migration checksum does not match.');
          error.code = 'MIGRATION_CHECKSUM_MISMATCH';
          throw error;
        }
        continue;
      }
      // This existing migration is idempotent, so existing installations can
      // safely execute it once when adopting the ledger.
      await client.query(sql);
      await client.query('INSERT INTO public.unimarket_schema_migrations(filename,checksum) VALUES($1,$2)', [file, checksum]);
    }
    stage = 'commit';
    await client.query('COMMIT');
    transaction = false;
  } catch (err) {
    if (transaction) {
      try { await client.query('ROLLBACK'); }
      catch (rollbackError) { discard = rollbackError; }
    }
    throw new Error(`Startup migration ${stage} failed (${err.code || err.name || 'Error'}).`, { cause: err });
  } finally {
    if (client) client.release(discard);
  }
}

async function startServer({ app, pool, port, host, startReservationExpiry, log = console,
  migrate = runStartupMigrations, startAuthMaintenance, registerStop = () => {}, signal }) {
  await migrate(pool);
  if (signal?.aborted) return null;
  // Express returns a Node HTTP server. Observe listen errors, including EADDRINUSE.
  const server = host ? app.listen(port, host) : app.listen(port);
  configureHttpServer(server);
  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
  });
  if (signal?.aborted) return server;
  registerStop(startReservationExpiry(pool));
  if (startAuthMaintenance) registerStop(startAuthMaintenance(pool));
  log.log(`UniMarket server running at http://localhost:${port}`);
  return server;
}

module.exports = { runStartupMigrations, startServer, startupMigrations: Object.freeze(startupMigrations) };
