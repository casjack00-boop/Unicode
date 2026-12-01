'use strict';
const { safeErrorId } = require('./http-security');

function healthHandler(pool, { production }, log = console) {
  return async (_req, res) => {
    try {
      if (production) {
        // Check access to the application schema, including when no students exist.
        // Bound the client wait; this is not server-side query cancellation.
        await pool.query({ text: 'SELECT id FROM public.users LIMIT 1', query_timeout: 5000 });
        return res.json({ status: 'ok', database: 'connected' });
      }
      const result = await pool.query('SELECT COUNT(*) AS students FROM users');
      return res.json({ status: 'ok', database: 'connected', students: Number(result.rows[0].students) });
    } catch (error) {
      log.error('Database health check failed:', safeErrorId(error));
      return res.status(503).json({ status: 'error', database: 'not connected' });
    }
  };
}
module.exports = { healthHandler };
