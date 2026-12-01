'use strict';
// Sends the 6-digit login code.
//   Gmail (GMAIL_USER + GMAIL_APP_PASSWORD in .env) -> real email
//   Resend (RESEND_API_KEY + UNIMARKET_MAIL_FROM)   -> real email
//   Explicit console (local only), or no credentials in development -> console code
const nodemailer = require('nodemailer');

function mailProvider(env = process.env) {
  const mode = env.UNIMARKET_MAIL_MODE;
  const production = env.NODE_ENV === 'production';
  const gmailConfigured = Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);
  const resendConfigured = Boolean(env.RESEND_API_KEY && env.UNIMARKET_MAIL_FROM);
  if (mode === 'console' && !production) return 'console';
  if (mode && mode !== 'email') throw new Error('Email delivery is not configured.');
  if (gmailConfigured) return 'gmail';
  if (resendConfigured) return 'resend';
  const partialCredentials = env.GMAIL_USER || env.GMAIL_APP_PASSWORD || env.RESEND_API_KEY || env.UNIMARKET_MAIL_FROM;
  if (!production && !mode && !partialCredentials) return 'console';
  throw new Error('Email delivery is not configured.');
}

function mailMode(env = process.env) {
  return mailProvider(env) === 'console' ? 'console' : 'email';
}

async function sendCode(email, code, { env = process.env, fetcher = globalThis.fetch, logger = console } = {}) {
  const provider = mailProvider(env);
  if (provider === 'console') {
    logger.log(`[DEV] Verification code for ${email}: ${code}`);
    return false;
  }

  const subject = `Your UniMarket code: ${code}`;
  const text = `Your UniMarket verification code is ${code}\n\nIt expires in 10 minutes. If you didn't ask for this, you can ignore this email.`;

  // Gmail
  if (provider === 'gmail') {
    const transport = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
    const result = await transport.sendMail({
      from: `UniMarket <${env.GMAIL_USER}>`,
      to: email,
      subject,
      text,
      html:
        `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px">` +
        `<h2 style="color:#002D72;margin:0 0 8px">UniMarket</h2>` +
        `<p>Your verification code is:</p>` +
        `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#002D72;margin:8px 0">${code}</p>` +
        `<p style="color:#5A6478">It expires in 10 minutes. If you didn't ask for this, you can ignore this email.</p>` +
        `</div>`
    });
    if (!result?.accepted?.length) throw new Error('Email delivery failed.');
    return true;
  }

  // Resend
  const response = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.UNIMARKET_MAIL_FROM, to: [email], subject, text }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Email delivery failed.');
  return true;
}

module.exports = { mailMode, sendCode };
