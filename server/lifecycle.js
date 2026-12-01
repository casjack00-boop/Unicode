// Wait for the HTTP server and background jobs to drain before closing pg.
function closeHttp(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close(error => error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve());
    server.closeIdleConnections?.();
  });
}

function runService({ start, pool, runtime = process, log = console, timeout = 15000 }) {
  const stops = [];
  const controller = new AbortController();
  let closing;
  const ready = Promise.resolve().then(() => start({
    registerStop: stop => { if (typeof stop === 'function') stops.push(stop); },
    signal: controller.signal
  }));

  function shutdown(reason, failed = false) {
    if (closing) return closing;
    controller.abort();
    if (failed) runtime.exitCode = 1;
    log.log(`UniMarket shutting down (${reason}).`);
    const deadline = setTimeout(() => {
      log.error('Shutdown deadline exceeded.');
      runtime.exit(1);
    }, timeout);
    closing = (async () => {
      const server = await ready.catch(() => null);
      // Start closing the listener and stop scheduling work immediately.
      const results = await Promise.allSettled([
        closeHttp(server), ...stops.map(stop => Promise.resolve().then(stop))
      ]);
      if (results.some(result => result.status === 'rejected')) {
        runtime.exitCode = 1;
        log.error('HTTP or worker shutdown failed.');
      }
      try { await pool.end(); }
      catch (error) {
        runtime.exitCode = 1;
        log.error('Database shutdown failed:', error.code || error.name || 'Error');
      }
    })().finally(() => {
      clearTimeout(deadline);
      runtime.removeListener('SIGINT', onInterrupt);
      runtime.removeListener('SIGTERM', onTerminate);
    });
    return closing;
  }
  const onInterrupt = () => { void shutdown('SIGINT'); };
  const onTerminate = () => { void shutdown('SIGTERM'); };
  runtime.on('SIGINT', onInterrupt);
  runtime.on('SIGTERM', onTerminate);
  ready.catch(error => {
    if (!controller.signal.aborted) {
      log.error('UniMarket startup failed:', error.message);
      void shutdown('startup failure', true);
    }
  });
  return { ready, shutdown };
}
module.exports = { closeHttp, runService };
