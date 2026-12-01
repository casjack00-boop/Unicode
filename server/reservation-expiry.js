const { startPeriodicWorker } = require('./periodic-worker');
// One sweep at startup and every minute. The database serializes workers.
function startReservationExpiry(pool, { interval = 60000, log = console } = {}) {
  return startPeriodicWorker(() => pool.query('SELECT uni_expire_reservations()'), {
    interval, log, label: 'Reservation expiry:'
  });
}
module.exports = { startReservationExpiry };
