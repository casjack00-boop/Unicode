const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const source = name => fs.readFileSync(path.join(__dirname, '../server', name), 'utf8');
const gmail = { GMAIL_USER: 'sender@example.test', GMAIL_APP_PASSWORD: 'fake-app-password' };
const resend = { RESEND_API_KEY: 'fake-key', UNIMARKET_MAIL_FROM: 'resend@example.test' };
const recipient = 'student@uttyler.edu';
const quiet = { log() { assert.fail('Verification code must not be logged'); } };
function setup(send = async () => ({ accepted: [recipient] })) {
  const options = [], messages = [], module = { exports: {} };
  vm.runInNewContext(source('mail.js'), { module, process: { env: {} }, console, AbortSignal,
    require(name) { assert.equal(name, 'nodemailer'); return { createTransport(opts) {
      options.push(opts); return { async sendMail(message) { messages.push(message); return send(message); } };
    } }; } });
  return { ...module.exports, options, messages };
}
function gateSetup(env, rows = [{ id: 7 }]) {
  const mail = setup(), calls = [], module = { exports: {} };
  vm.runInNewContext(source('requireUser.js'), { module, console,
    require(name) {
      if (name === 'crypto') return crypto;
      if (name === './auth-rules') return require('../server/auth-rules');
      if (name === './mail') return { mailMode: () => mail.mailMode(env) };
      if (name === './db') return { async query(sql, params) { calls.push({ sql, params }); return { rows }; } };
      throw Error(name);
    } });
  const req = { cookies: { session: 'a'.repeat(64) } };
  const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  let next = false;
  return { calls, req, res, async run() { await module.exports(req, res, () => { next = true; }); return next; } };
}
test('Gmail credentials enable email mode without an explicit mode', () => {
  const m = setup(); assert.equal(m.mailMode(gmail), 'email');
});
test('explicit development console never sends through a configured provider', async () => {
  const m = setup(), lines = [];
  assert.equal(await m.sendCode(recipient, '123456', { env: { ...gmail, ...resend, UNIMARKET_MAIL_MODE: 'console' }, logger: { log: s => lines.push(s) } }), false);
  assert.equal(m.options.length, 0); assert.match(lines[0], /123456/);
});
test('production console is rejected even with Gmail credentials', () => {
  assert.throws(() => setup().mailMode({ ...gmail, NODE_ENV: 'production', UNIMARKET_MAIL_MODE: 'console' }), /not configured/);
});
test('partial credentials and unknown modes do not silently enable console', () => {
  const m = setup();
  for (const env of [{ GMAIL_USER: gmail.GMAIL_USER }, { GMAIL_APP_PASSWORD: gmail.GMAIL_APP_PASSWORD }, { RESEND_API_KEY: 'fake' }, { ...gmail, UNIMARKET_MAIL_MODE: 'typo' }]) {
    assert.throws(() => m.mailMode(env), /not configured/);
  }
});
test('Gmail sends the code to the requested recipient without logging and uses finite SMTP timeouts', async () => {
  const m = setup();
  assert.equal(await m.sendCode(recipient, '123456', { env: gmail, logger: quiet }), true);
  const [opts] = m.options, [message] = m.messages;
  assert.equal(opts.service, 'gmail'); assert.equal(opts.auth.user, gmail.GMAIL_USER); assert.equal(opts.auth.pass, gmail.GMAIL_APP_PASSWORD);
  for (const key of ['connectionTimeout', 'greetingTimeout', 'socketTimeout']) assert.ok(Number.isFinite(opts[key]) && opts[key] > 0);
  assert.equal(message.from, `UniMarket <${gmail.GMAIL_USER}>`); assert.equal(message.to, recipient);
  for (const part of ['subject', 'text', 'html']) assert.match(message[part], /123456/);
});
test('Gmail transport credentials do not leak between configurations', async () => {
  const m = setup();
  await m.sendCode(recipient, '123456', { env: gmail, logger: quiet });
  await m.sendCode(recipient, '123456', { env: { ...gmail, GMAIL_USER: 'other@example.test', GMAIL_APP_PASSWORD: 'other-password' }, logger: quiet });
  assert.equal(m.options.length, 2); assert.equal(m.options[1].auth.pass, 'other-password'); assert.match(m.messages[1].from, /other@example.test/);
});
test('Gmail failure never falls back to console or Resend', async () => {
  const m = setup(async () => { throw Error('SMTP failed'); });
  await assert.rejects(m.sendCode(recipient, '123456', { env: { ...gmail, ...resend }, logger: quiet, fetcher: () => assert.fail('Unexpected fallback') }), /SMTP failed/);
});
test('Gmail result without an accepted recipient is treated as failure', async () => {
  const m = setup(async () => ({ accepted: [] }));
  await assert.rejects(m.sendCode(recipient, '123456', { env: gmail, logger: quiet }), /Email delivery failed/);
});
test('Resend remains available when Gmail is not configured', async () => {
  const m = setup();
  assert.equal(await m.sendCode(recipient, '123456', { env: resend, logger: quiet, fetcher: async (url, opts) => { assert.match(url, /resend/); assert.equal(JSON.parse(opts.body).to[0], recipient); return { ok: true }; } }), true);
  assert.equal(m.options.length, 0);
});
test('implicit Gmail and Resend modes require email-authenticated sessions', async () => {
  for (const env of [gmail, resend, { ...gmail, NODE_ENV: 'production' }]) {
    const g = gateSetup(env); assert.equal(await g.run(), true); assert.equal(g.calls[0].params[1], true); assert.match(g.calls[0].sql, /s.email_authenticated/);
  }
});
test('development console sessions remain supported and failed configuration denies access', async () => {
  const local = gateSetup({ ...gmail, UNIMARKET_MAIL_MODE: 'console' }); assert.equal(await local.run(), true); assert.equal(local.calls[0].params[1], false);
  const bad = gateSetup({ NODE_ENV: 'production' }); assert.equal(await bad.run(), false); assert.equal(bad.res.code, 503); assert.equal(bad.calls.length, 0);
  const denied = gateSetup(gmail, []); assert.equal(await denied.run(), false); assert.equal(denied.res.code, 401);
});
