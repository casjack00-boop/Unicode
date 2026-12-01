// One sweep at a time; stopping waits for the current sweep to finish.
function startPeriodicWorker(sweep, { interval, label, log = console }) {
  let stopped = false;
  let pending = null;
  function tick() {
    if (stopped || pending) return;
    pending = Promise.resolve().then(sweep).catch(error => {
      log.error(label, error.code || error.name || 'Error');
    }).finally(() => { pending = null; });
  }
  tick();
  const timer = setInterval(tick, interval);
  timer.unref();
  return async function stop() {
    stopped = true;
    clearInterval(timer);
    await pending;
  };
}
module.exports = { startPeriodicWorker };
