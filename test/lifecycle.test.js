const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { runService } = require('../server/lifecycle');
const { startServer } = require('../server/startup');
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const runtime = new EventEmitter(), events = [];
  runtime.exit = code => events.push(['exit',code]);
  const log = { log(){}, error(){} };
  const pool = { async end(){ events.push('pool'); } };
  return { runtime, events, log, pool };
}
test('SIGINT stops the HTTP listener and workers before ending the pool; repeat signals do not duplicate shutdown', async () => {
  const f = fixture(); let close, finish;
  const server = { close(cb){ f.events.push('http'); close = cb; }, closeIdleConnections(){ f.events.push('idle'); } };
  const service = runService({ ...f, start: async ({registerStop}) => {
    registerStop(() => { f.events.push('worker'); return new Promise(r => {finish=r;}); }); return server;
  }});
  await service.ready;
  f.runtime.emit('SIGINT'); await turn();
  f.runtime.emit('SIGTERM');
  assert.deepEqual(f.events,['http','idle','worker']);
  close(); await turn(); assert.ok(!f.events.includes('pool'));
  finish(); await service.shutdown('again');
  assert.deepEqual(f.events,['http','idle','worker','pool']);
  assert.equal(f.runtime.listenerCount('SIGINT'),0);
});
test('startup failure closes the pool and marks the process unsuccessful', async () => {
  const f = fixture();
  const service = runService({ ...f, start: async () => {throw new Error('failed');} });
  await assert.rejects(service.ready,/failed/);
  await service.shutdown('again');
  assert.deepEqual(f.events,['pool']); assert.equal(f.runtime.exitCode,1);
});
test('shutdown during migration prevents listening and worker startup', async () => {
  const f = fixture(); let release;
  const service = runService({ ...f, start: ({signal,registerStop}) => startServer({
    pool:f.pool, port:3001, app:{listen(){assert.fail('must not listen');}},
    migrate:()=>new Promise(r=>{release=r;}), startReservationExpiry(){assert.fail('must not start');}, signal,registerStop
  }) });
  await turn(); const closing=service.shutdown('SIGINT'); release();
  assert.equal(await service.ready,null); await closing;
  assert.deepEqual(f.events,['pool']);
});
test('shutdown deadline forces a nonzero exit if an in-flight request never drains', async () => {
  const f = fixture(); let close;
  const service = runService({ ...f, timeout:10, start: async()=>({close(cb){close=cb;}}) });
  await service.ready; const done=service.shutdown('SIGTERM');
  await new Promise(r=>setTimeout(r,30)); assert.deepEqual(f.events,[['exit',1]]);
  close(); await done;
});
test('pool shutdown still runs after a worker or HTTP close failure', async () => {
  const f = fixture();
  const service=runService({...f,start:async({registerStop})=>{
    registerStop(async()=>{throw new Error('worker');});
    return {close(cb){cb(new Error('close'));}};
  }});
  await service.ready; await service.shutdown('SIGTERM');
  assert.deepEqual(f.events,['pool']); assert.equal(f.runtime.exitCode,1);
});
