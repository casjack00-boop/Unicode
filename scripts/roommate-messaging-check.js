// Guarded HTTP integration check. Creates and removes its own temporary fixtures.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadIntegrationEnvironment, verifyIntegrationDatabase } = require('./integration-environment');
let pool, base;
const tag = crypto.randomBytes(8).toString('hex');
const ids = [];
let safeDatabase = false;

async function student(role, verified = true) {
  const result = await pool.query('INSERT INTO users(email,display_name,verified) VALUES($1,$2,$3) RETURNING id',
    [`roommate-check-${tag}-${role}@patriots.uttyler.edu`, `QA ${role}`, verified]);
  const id = result.rows[0].id;
  ids.push(id);
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '10 minutes')",
    [crypto.createHash('sha256').update(token).digest('hex'), id]);
  return { id, token };
}
async function post(owner) {
  return (await pool.query("INSERT INTO roommate_posts(user_id,title,budget_cents,location) VALUES($1,$2,50000,'either') RETURNING id",
    [owner.id, `QA roommate ${tag}`])).rows[0].id;
}
async function request(path, student, method = 'GET', body) {
  const headers = { 'Content-Type': 'application/json' };
  if (student) headers.Cookie = `session=${student.token}`;
  const r = await fetch(base + '/api/messages/conversations' + path,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000), redirect: 'manual' });
  return { status: r.status, body: await r.json() };
}
const start = (who, id) => request('', who, 'POST', { roommate_post_id: id });
function expect(result, status, label) {
  assert.equal(result.status, status, label); return result.body;
}
async function run() {
  const config = loadIntegrationEnvironment({ http: true });
  base = config.origin;
  pool = require('../server/db');
  await verifyIntegrationDatabase(pool, config);
  safeDatabase = true;
  const buyer = await student('buyer'), owner = await student('owner'), outsider = await student('outsider');
  const unverified = await student('unverified', false);
  const id = await post(owner);
  expect(await start(null, id), 401, 'Anonymous request must fail');
  expect(await start(owner, id), 400, 'Self-contact must fail');
  expect(await start(buyer, await post(unverified)), 404, 'Unverified poster must fail');
  console.log('PASS authentication, self-contact and verified poster checks');

  const results = await Promise.all(Array.from({ length: 8 }, () => start(buyer, id)));
  const conversation = expect(results[0], 200, 'First conversation request').id;
  assert.ok(Number.isInteger(conversation));
  for (const r of results) assert.equal(expect(r, 200, 'Parallel conversation request').id, conversation);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM conversations WHERE roommate_post_id=$1 AND buyer_id=$2 AND seller_id=$3',
    [id, buyer.id, owner.id])).rows[0].n, 1);
  console.log('PASS eight parallel requests returned one conversation ID and one database row');

  expect(await request(`/${conversation}`, outsider), 404, 'Outsider history must fail');
  expect(await request(`/${conversation}`, outsider, 'POST', { body: 'unauthorised' }), 404, 'Outsider write must fail');
  const message = expect(await request(`/${conversation}`, buyer, 'POST', { body: 'QA private message' }), 201, 'Participant message').message;
  const alerts = (await pool.query('SELECT user_id, body, target_id FROM notifications WHERE event_key=$1', [`message:${message.id}`])).rows;
  assert.equal(alerts.length, 1); assert.equal(alerts[0].user_id, owner.id);
  assert.equal(alerts[0].target_id, conversation); assert.equal(alerts[0].body, 'You received a new message.');
  const history = expect(await request(`/${conversation}`, owner), 200, 'Participant history');
  assert.ok(history.messages.some(m => m.id === message.id));
  console.log('PASS participant-only history, sending and private notifications');

  await pool.query("UPDATE roommate_posts SET status='removed' WHERE id=$1", [id]);
  assert.equal(expect(await start(buyer, id), 200, 'Reopen existing chat after removal').id, conversation);
  expect(await start(outsider, id), 404, 'New conversation on removed post must fail');
  console.log('PASS removed posts cannot start new chats; existing chat remains available');

  // Start a removal but leave it uncommitted. The API must wait on the row lock
  // and reject the new conversation when the removal commits.
  const raceId = await post(owner);
  const lock = await pool.connect();
  let pending;
  try {
    await lock.query('BEGIN');
    await lock.query("UPDATE roommate_posts SET status='removed' WHERE id=$1", [raceId]);
    pending = start(outsider, raceId);
    // Prevent an early rejection becoming unhandled while we inspect the lock.
    pending.catch(() => {});
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      const result = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
        AND pid<>pg_backend_pid() AND wait_event_type='Lock'
        AND query LIKE 'INSERT INTO conversations (roommate_post_id,%'`);
      if (result.rowCount) { waiting = true; break; }
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.ok(waiting, 'API insertion did not wait for the in-progress removal');
    await lock.query('COMMIT');
    expect(await pending, 404, 'Concurrent removal must prevent insertion');
    console.log('PASS in-progress removal prevents a new conversation after commit');
  } finally {
    await lock.query('ROLLBACK'); lock.release();
    if (pending) await pending.catch(() => {});
  }

  await pool.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES($1,$2)', [owner.id, buyer.id]);
  expect(await start(buyer, id), 403, 'Blocked reopen must fail');
  expect(await request(`/${conversation}`, buyer, 'POST', { body: 'blocked' }), 403, 'Blocked send must fail');
  await pool.query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2', [owner.id, buyer.id]);
  await pool.query('UPDATE users SET suspended_at=now() WHERE id=$1', [owner.id]);
  expect(await start(buyer, id), 403, 'Suspended contact must fail');
  expect(await request(`/${conversation}`, owner), 401, 'Suspended session must be revoked');
  console.log('PASS block and suspension protections');
}
(async () => {
  try { await run(); }
  finally {
    try {
      if (safeDatabase && ids.length) {
        await pool.query('DELETE FROM users WHERE id=ANY($1::integer[]) AND email LIKE $2', [ids, `roommate-check-${tag}-%`]);
        console.log('Temporary QA accounts and their dependent records removed.');
      }
    } finally { await pool?.end(); }
  }
})().catch(error => { console.error('Roommate check failed:', error.code || error.name, error.code ? '' : error.message); process.exitCode = 1; });
