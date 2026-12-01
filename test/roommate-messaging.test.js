const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../server/routes/messages.js'), 'utf8');
const { safetyError } = require('../server/safety-rules');
const active = { user_id: 9, status: 'active', verified: true };

function setup(responses = [], body = { roommate_post_id: 12, seller_id: 99, buyer_id: 99 }) {
  const routes = {}, calls = [], middleware = [];
  const requireUser = () => {};
  const router = { use(fn) { middleware.push(fn); } };
  for (const method of ['get', 'post', 'patch']) router[method] = (path, fn) => { routes[method + path] = fn; };
  vm.runInNewContext(source, { require(name) {
    if (name === '../http-security') return require('../server/http-security');
    if (name === 'express') return { Router: () => router };
    if (name === '../requireUser') return requireUser;
    if (name === '../safety-rules') return { safetyError };
    if (name === '../db') return { async query(sql, params) {
      calls.push({ sql, params: Array.from(params) });
      const rows = responses.shift();
      if (rows instanceof Error) throw rows;
      assert.ok(Array.isArray(rows), 'Unexpected database query');
      return { rows };
    } };
    throw new Error('Unexpected import');
  }, module: {}, console: { error() {} } });
  const req = { user: { id: 42 }, body, params: { id: '17' } };
  const res = { code: 200, status(n) { this.code = n; return this; }, json(data) { this.body = data; return this; } };
  return { calls, req, res, routes, middleware, requireUser, start: () => routes['post/conversations'](req, res) };
}

test('roommate conversations require authenticated sessions', () => {
  const s = setup();
  assert.ok(s.middleware.includes(s.requireUser));
});
test('invalid roommate post IDs fail before database access', async () => {
  for (const id of [0, -1, 1.5, 'abc', 2147483648, {}]) {
    const s = setup([], { roommate_post_id: id });
    await s.start(); assert.equal(s.res.code, 400); assert.equal(s.calls.length, 0);
  }
});
test('unknown roommate post returns 404', async () => {
  const s = setup([[]]); await s.start(); assert.equal(s.res.code, 404);
});
test('poster cannot start a chat with themselves', async () => {
  const s = setup([[{ ...active, user_id: 42 }]]);
  await s.start(); assert.equal(s.res.code, 400); assert.equal(s.calls.length, 1);
});
test('blocked or suspended contact cannot reopen a roommate conversation', async () => {
  const s = setup([[active], [{ blocked: true }]]);
  await s.start(); assert.equal(s.res.code, 403); assert.equal(s.calls.length, 2);
  assert.deepEqual(s.calls[1].params, [42, 9]);
});
test('existing roommate conversations remain accessible after post removal', async () => {
  const s = setup([[{ ...active, status: 'removed' }], [{ blocked: false }], [{ id: 17 }]]);
  await s.start(); assert.equal(s.res.body.id, 17); assert.equal(s.calls.length, 3);
  assert.deepEqual(s.calls[2].params, [12, 42, 9]);
});
test('removed posts and unverified posters cannot start new conversations', async () => {
  for (const post of [{ ...active, status: 'removed' }, { ...active, verified: false }]) {
    const s = setup([[post], [{ blocked: false }], []]);
    await s.start(); assert.equal(s.res.code, 404); assert.equal(s.calls.length, 3);
  }
});
test('new roommate contact derives both participants and uses the partial unique index', async () => {
  const s = setup([[active], [{ blocked: false }], [], [{ id: 17 }]]);
  await s.start(); assert.equal(s.res.code, 200); assert.equal(s.res.body.id, 17);
  const insert = s.calls[3];
  assert.deepEqual(insert.params, [12, 42, 9]);
  assert.match(insert.sql, /SELECT r\.id, \$2, r\.user_id/);
  assert.match(insert.sql, /r\.user_id = \$3 AND r\.user_id <> \$2/);
  assert.match(insert.sql, /ON CONFLICT \(roommate_post_id, buyer_id, seller_id\) WHERE roommate_post_id IS NOT NULL/);
  assert.match(insert.sql, /DO UPDATE SET roommate_post_id = EXCLUDED\.roommate_post_id\s+RETURNING id/);
});
test('insert rechecks active and verified poster with row locks and returns 404 if unavailable', async () => {
  const s = setup([[active], [{ blocked: false }], [], []]);
  await s.start(); assert.equal(s.res.code, 404);
  assert.match(s.calls[3].sql, /r\.status = 'active' AND u\.verified AND u\.suspended_at IS NULL/);
  assert.match(s.calls[3].sql, /FOR SHARE OF r, u/);
});
test('database contact guard rejection remains a safe 403', async () => {
  const error = Object.assign(new Error('Private database details'), { code: 'UMB01' });
  const s = setup([[active], [{ blocked: false }], [], error]);
  await s.start(); assert.equal(s.res.code, 403);
  assert.equal(s.res.body.error, 'Contact with this student is unavailable.');
});
test('outsiders cannot read roommate conversation history', async () => {
  const s = setup([[]]); await s.routes['get/conversations/:id'](s.req, s.res);
  assert.equal(s.res.code, 404); assert.equal(s.calls.length, 1);
  assert.match(s.calls[0].sql, /c\.buyer_id = \$1 OR c\.seller_id = \$1/);
});
