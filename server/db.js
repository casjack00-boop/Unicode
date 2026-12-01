// One shared connection pool for the whole app.
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  max: 10,
});
// Idle client failures are emitted by the pool, not by an active query.
// Register a listener so a transient database outage does not crash Node.
pool.on('error', error => console.error('Idle database connection failed:', error.code || error.name));

module.exports = pool;
