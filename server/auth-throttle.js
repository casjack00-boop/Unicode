'use strict';
const { retryResponse } = require('./auth-rules');
const { isIP } = require('node:net');

// Direct requests use the transport peer; the validated production boundary
// may supply a proxy client address. IPv6 privacy addresses share a /64.
function sourceKey(address) {
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return 'unknown';
  const canonical = new URL(`http://[${address.split('%')[0]}]/`).hostname.slice(1, -1);
  const [left, right] = canonical.split('::');
  const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
  const parts = (right === undefined ? a : [...a, ...Array(8-a.length-b.length).fill('0'), ...b]).map(x => parseInt(x,16));
  if (parts.slice(0,5).every(x=>x===0) && parts[5]===65535) {
    return [parts[6]>>8, parts[6]&255, parts[7]>>8, parts[7]&255].join('.');
  }
  return parts.slice(0,4).map(x=>x.toString(16)).join(':')+'::/64';
}

const defaults = {
  request: { sourceMax: 60, sourceMs: 600000, globalMax: 120, globalMs: 60000 },
  verify: { sourceMax: 200, sourceMs: 600000, globalMax: 600, globalMs: 60000 }
};

function createAuthThrottle({ now = Date.now, limits = defaults, maxSources = 10000 } = {}) {
  const states = new Map();
  return function check(kind, address) {
    const policy = limits[kind];
    if (!policy) throw new Error('Unknown authentication limit');
    const time = now(), key = sourceKey(address);
    if (!states.has(kind)) states.set(kind, { sources: new Map(), global: null, sweepAt: 0 });
    const state = states.get(kind);
    if (time >= state.sweepAt) {
      for (const [k,v] of state.sources) if (v.until <= time) state.sources.delete(k);
      state.sweepAt = time + 60000;
    }
    if (!state.global || state.global.until <= time) state.global = { count: 0, until: time + policy.globalMs };
    let entry = state.sources.get(key);
    if (entry && entry.until <= time) { state.sources.delete(key); entry = null; }
    if (entry && entry.count >= policy.sourceMax) return Math.max(1,Math.ceil((entry.until-time)/1000));
    if (state.global.count >= policy.globalMax) return Math.max(1,Math.ceil((state.global.until-time)/1000));
    if (!entry) {
      // Never evict live counters to make room for new attacker-controlled keys.
      if (state.sources.size >= maxSources) return 60;
      entry = {count: 0, until: time + policy.sourceMs};
      state.sources.set(key,entry);
    }
    entry.count++;
    state.global.count++;
    return 0;
  };
}

function enforceAuthThrottle(check, kind, req, res) {
  const retry = check(kind, req.unimarketClientAddress ?? req.socket?.remoteAddress);
  if (!retry) return true;
  retryResponse(res,retry,'Too many authentication requests.');
  return false;
}
module.exports = { sourceKey, createAuthThrottle, enforceAuthThrottle };
