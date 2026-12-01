const { startPeriodicWorker } = require('./periodic-worker');
const BATCH_SIZE = 500;

// The caller owns the transaction. Keep recent verification records even if
// used or expired: the issuance and failed-attempt budgets depend on them.
async function pruneAuthenticationRecords(client) {
  const sessions = await client.query(`WITH expired AS (
    SELECT token_hash FROM sessions WHERE expires_at <= now()
    ORDER BY expires_at, token_hash LIMIT $1 FOR UPDATE SKIP LOCKED
  ) DELETE FROM sessions s USING expired e WHERE s.token_hash = e.token_hash`, [BATCH_SIZE]);
  const codes = await client.query(`WITH expired AS (
    SELECT id FROM verification_codes
    WHERE created_at < now() - interval '24 hours' AND expires_at <= now()
    ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
  ) DELETE FROM verification_codes v USING expired e WHERE v.id = e.id`, [BATCH_SIZE]);
  return { sessions: sessions.rowCount, codes: codes.rowCount };
}

async function sweepAuthentication(pool) {
  const client = await pool.connect();
  let discard;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query("SET LOCAL lock_timeout = '1s'");
    const result = await pruneAuthenticationRecords(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch (rollbackError) { discard = rollbackError; }
    throw error;
  } finally {
    client.release(discard);
  }
}

function startAuthMaintenance(pool, { interval = 15 * 60000, log = console } = {}) {
  return startPeriodicWorker(() => sweepAuthentication(pool), {
    interval, log, label: 'Authentication maintenance:'
  });
}
module.exports = { BATCH_SIZE, pruneAuthenticationRecords, sweepAuthentication, startAuthMaintenance };
