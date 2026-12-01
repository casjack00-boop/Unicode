const express = require('express');
const crypto = require('crypto');
const pool = require('../db');
const requireUser = require('../requireUser');
const {mailMode,sendCode}=require('../mail');

const router = express.Router();

const { studentEmail, validSessionToken, sessionCookieOptions, verificationKey, codeHash, matchesCodeHash, MAX_CODE_ATTEMPTS, MAX_ACCOUNT_ATTEMPTS, MAX_HOURLY_REQUESTS, attemptBudget, retryResponse } = require('../auth-rules');

const { createAuthThrottle, enforceAuthThrottle } = require('../auth-throttle');
const authThrottle = createAuthThrottle();

// Rules for codes and logins
const SESSION_DAYS = 30;

// High-entropy session tokens can retain their existing SHA-256 representation.
function hashCode(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

// The caller holds the user's row lock. Resends and verification therefore
// share one persisted budget; old, used codes still contribute to the total.
async function accountAttempts(c,userId) {
  const {rows}=await c.query(`SELECT attempts, CEIL(EXTRACT(EPOCH FROM (created_at+interval '70 minutes'-now())))::int AS retry_after
    FROM verification_codes WHERE user_id=$1 AND attempts>0 AND created_at>now()-interval '70 minutes'
    ORDER BY created_at,id`,[userId]);
  return attemptBudget(rows);
}
const accountLocked=(res,retry)=>retryResponse(res,retry,'Too many incorrect verification attempts.');

// Keep development console codes available; production requires configured email delivery.
router.post('/request-code', async (req,res)=>{
  const email=studentEmail(req.body?.email);
  const rawName=req.body?.displayName;
  const displayName=typeof rawName==='string'?rawName.trim():'';
  if(!email)
    return res.status(400).json({error:'Please use your UT Tyler email.'});
  if((rawName!=null&&typeof rawName!=='string')||displayName.length>100||displayName.includes('\0'))return res.status(400).json({error:'Name must be text of at most 100 characters.'});
  if(!enforceAuthThrottle(authThrottle,'request',req,res))return;
  let mode,key;try{mode=mailMode();key=verificationKey();}catch(e){return res.status(503).json({error:'Authentication is not configured. Contact the project administrator.'});}
  let c;try{
    c=await pool.connect();await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(71304,hashtext($1))',[email]);
    let user=(await c.query('SELECT id,suspended_at FROM users WHERE email=$1 FOR UPDATE',[email])).rows[0];
    if(!user){if(!displayName){await c.query('ROLLBACK');return res.status(400).json({error:'Please enter your name to sign up.',needsName:true});}
      user=(await c.query('INSERT INTO users(email,display_name) VALUES($1,$2) RETURNING id,suspended_at',[email,displayName])).rows[0];}
    if(user.suspended_at){await c.query('ROLLBACK');return res.status(403).json({error:'Account unavailable. Contact the project administrator.'});}
    const budget=await accountAttempts(c,user.id);
    if(budget.retry){await c.query('ROLLBACK');return accountLocked(res,budget.retry);}
    const {rows:recent}=await c.query(`SELECT CEIL(EXTRACT(EPOCH FROM (created_at+interval '1 hour'-now())))::int AS hourly_retry,
      GREATEST(0,CEIL(EXTRACT(EPOCH FROM (created_at+interval '60 seconds'-now())))::int) AS cooldown_retry
      FROM verification_codes WHERE user_id=$1 AND created_at>now()-interval '1 hour'
      ORDER BY created_at DESC,id DESC LIMIT $2`,[user.id,MAX_HOURLY_REQUESTS]);
    const hourly=recent.length>=MAX_HOURLY_REQUESTS?recent[MAX_HOURLY_REQUESTS-1].hourly_retry:0;
    const cooldown=recent[0]?.cooldown_retry||0;
    if(hourly||cooldown){
      await c.query('ROLLBACK');
      if(hourly>=cooldown)return retryResponse(res,hourly,'You have reached the verification code request limit (10 per hour).');
      return retryResponse(res,cooldown,'A verification code was requested recently.');
    }
    // Retain recent requests for hourly quotas, prune old expired codes for this account.
    await c.query("DELETE FROM verification_codes WHERE user_id=$1 AND created_at<now()-interval '24 hours' AND expires_at<=now()",[user.id]);
    await c.query('UPDATE verification_codes SET used=true WHERE user_id=$1 AND NOT used',[user.id]);
    const code=crypto.randomInt(0,1000000).toString().padStart(6,'0');
    const issued=(await c.query("INSERT INTO verification_codes(user_id,code_hash,expires_at) VALUES($1,$2,now()+interval '10 minutes') RETURNING id",[user.id,codeHash(email,code,key)])).rows[0];
    // Commit a request before delivery so provider failures still count against throttling.
    await c.query('COMMIT');
    // Do not hold a scarce database connection during an external SMTP/API call.
    c.release();c=undefined;
    try{
      const emailed=await sendCode(email,code);
      if(emailed!==(mode==='email'))throw new Error('Delivery mode changed');
      if(emailed){
        const marked=await pool.query('UPDATE verification_codes SET delivered_by_email=true WHERE id=$1 AND NOT used AND expires_at>now()',[issued.id]);
        if(!marked.rowCount)return res.status(409).json({error:'That code is no longer current. Please request a new one.'});
      }
    }catch(e){
      await pool.query('UPDATE verification_codes SET used=true WHERE id=$1',[issued.id]);
      return res.status(503).json({error:'Unable to deliver a verification code. Please try again later.'});
    }
    res.json({ok:true,message:mode==='email'?'Code sent! Check your email.':'Development code generated. Check the local server console.'});
  }catch(e){if(c)await c.query('ROLLBACK').catch(()=>{});console.error('Auth request:',e.code||e.name);res.status(500).json({error:'Something went wrong. Please try again.'});}finally{c?.release();}
});

router.post('/verify-code',async(req,res)=>{
  const email=studentEmail(req.body?.email),code=typeof req.body?.code==='string'?req.body.code.trim():'';
  const invalid=()=>res.status(400).json({error:'That code is invalid or expired. Request a new one.'});
  if(!email||!/^\d{6}$/.test(code))return invalid();
  if(!enforceAuthThrottle(authThrottle,'verify',req,res))return;
  let mode,key;try{mode=mailMode();key=verificationKey();}catch(e){return res.status(503).json({error:'Authentication is not configured.'});}
  let c;try{c=await pool.connect();await c.query('BEGIN');
    const user=(await c.query('SELECT id,suspended_at FROM users WHERE email=$1 FOR UPDATE',[email])).rows[0];
    if(!user||user.suspended_at){await c.query('ROLLBACK');return invalid();}
    const budget=await accountAttempts(c,user.id);
    if(budget.retry){await c.query('ROLLBACK');return accountLocked(res,budget.retry);}
    const r=(await c.query(`SELECT id,code_hash,attempts,delivered_by_email,expires_at<=now() AS expired FROM verification_codes
      WHERE user_id=$1 AND NOT used ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE`,[user.id])).rows[0];
    if(!r||(mode==='email'&&!r.delivered_by_email)){await c.query('ROLLBACK');return invalid();}
    if(r.expired){await c.query('ROLLBACK');return res.status(400).json({error:'Your verification code has expired. Please request a new one.'});}
    if(r.attempts>=MAX_CODE_ATTEMPTS){await c.query('ROLLBACK');return res.status(400).json({error:'Too many incorrect attempts for this code. Please request a new code when available.'});}
    if(!matchesCodeHash(email,code,r.code_hash,key)){
      await c.query('UPDATE verification_codes SET attempts=attempts+1 WHERE id=$1',[r.id]);
      const remaining=Math.min(MAX_CODE_ATTEMPTS-r.attempts-1,MAX_ACCOUNT_ATTEMPTS-budget.total-1);
      const updated=remaining===0&&budget.total+1>=MAX_ACCOUNT_ATTEMPTS?await accountAttempts(c,user.id):null;
      await c.query('COMMIT');
      if(updated?.retry)return accountLocked(res,updated.retry);
      return res.status(400).json({error:remaining>0?`Incorrect verification code. You have ${remaining} attempt${remaining===1?'':'s'} remaining.`:'Too many incorrect attempts for this code. Please request a new code when available.',attemptsRemaining:Math.max(0,remaining)});
    }
    await c.query('UPDATE verification_codes SET used=true WHERE id=$1',[r.id]);
    await c.query('UPDATE users SET verified=true,email_verified_at=CASE WHEN $2 THEN now() ELSE email_verified_at END WHERE id=$1',[user.id,r.delivered_by_email]);
    const token=crypto.randomBytes(32).toString('hex');
    await c.query("INSERT INTO sessions(token_hash,user_id,expires_at,email_authenticated) VALUES($1,$2,now()+interval '30 days',$3)",[hashCode(token),user.id,r.delivered_by_email]);
    await c.query('COMMIT');
    res.cookie('session',token,{...sessionCookieOptions(),maxAge:SESSION_DAYS*24*60*60*1000});
    res.json({ok:true,message:'You are verified and logged in!'});
  }catch(e){if(c)await c.query('ROLLBACK').catch(()=>{});console.error('Auth verify:',e.code||e.name);res.status(500).json({error:'Something went wrong. Please try again.'});}finally{c?.release();}
});

// WHO AM I: returns the logged-in student
router.get('/me', requireUser, (req, res) => {
  res.json({ user: req.user });
});

// LOG OUT: deletes the session and clears the cookie
router.post('/logout', async (req, res) => {
  const token = req.cookies?.session;
  if (validSessionToken(token)) {
    try {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashCode(token)]);
    } catch (err) {
      console.error('Auth logout:',err.code||err.name);
      // Retain the cookie so the user can retry revocation; never report false success.
      return res.status(503).json({error:'Unable to log out. Please try again.'});
    }
  }
  res.clearCookie('session',sessionCookieOptions());
  res.json({ ok: true, message: 'Logged out.' });
});

module.exports = router;