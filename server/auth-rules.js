'use strict';
const crypto = require('node:crypto');
const domains = new Set(['patriots.uttyler.edu', 'uttyler.edu']);

// Accept one plain mailbox only, never a display name or address list.
function studentEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return null;
  const parts = email.split('@');
  if (parts.length !== 2 || !domains.has(parts[1])) return null;
  const local = parts[0];
  if (local.length > 64 || !/^[a-z0-9_+'-]+(?:\.[a-z0-9_+'-]+)*$/.test(local)) return null;
  return email;
}
function validSessionToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}
function sessionCookieOptions(env = process.env) {
  return { httpOnly: true, sameSite: 'lax', secure: env.NODE_ENV === 'production', path: '/' };
}
// Development codes expire across restarts unless a stable key is configured.
const developmentKey = crypto.randomBytes(32);
function verificationKey(env = process.env) {
  const value = env.UNIMARKET_CODE_SECRET;
  if (typeof value === 'string' && /^[a-fA-F0-9]{64}$/.test(value)) return Buffer.from(value,'hex');
  if (value !== undefined || env.NODE_ENV === 'production') throw new Error('Verification secret is not configured');
  return developmentKey;
}
function codeHash(email, code, key) {
  return 'v1:' + crypto.createHmac('sha256', key).update(JSON.stringify([email,code])).digest('hex');
}
function matchesCodeHash(email, code, hash, key) {
  if (typeof hash !== 'string' || !/^v1:[a-f0-9]{64}$/.test(hash)) return false;
  return crypto.timingSafeEqual(Buffer.from(codeHash(email,code,key).slice(3),'hex'), Buffer.from(hash.slice(3),'hex'));
}
// Codes are valid for at most ten minutes. Retaining attempts by issuance
// time for 70 minutes conservatively covers every rolling hour of guesses.
const MAX_CODE_ATTEMPTS = 5;
const MAX_ACCOUNT_ATTEMPTS = 10;
const MAX_HOURLY_REQUESTS = 10;
function attemptBudget(rows) {
  const total = rows.reduce((sum,row)=>sum+Number(row.attempts),0);
  let remaining = total, retry = 0;
  for (const row of rows) {
    if (remaining < MAX_ACCOUNT_ATTEMPTS) break;
    remaining -= Number(row.attempts);
    retry = Number(row.retry_after);
  }
  return { total, retry };
}
function waitText(seconds) {
  const n = Math.max(1,Math.ceil(seconds));
  if(n < 60) return `${n} second${n===1?'':'s'}`;
  const minutes = Math.ceil(n/60);
  return `${minutes} minute${minutes===1?'':'s'}`;
}
function retryResponse(res, seconds, reason) {
  const retry = Math.max(1,Math.ceil(seconds));
  res.setHeader('Retry-After',String(retry));
  return res.status(429).json({error:`${reason} Please try again in ${waitText(retry)}.`,retryAfter:retry});
}
module.exports = { MAX_CODE_ATTEMPTS, MAX_ACCOUNT_ATTEMPTS, MAX_HOURLY_REQUESTS, attemptBudget, waitText, retryResponse, studentEmail, validSessionToken, sessionCookieOptions, verificationKey, codeHash, matchesCodeHash };
