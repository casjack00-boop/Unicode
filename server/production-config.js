'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { isIP } = require('node:net');
const { verificationKey } = require('./auth-rules');

function validateConfig(env = process.env, { mailMode, filesystem = fs, root = path.join(__dirname, '..') } = {}) {
  const fail = name => { throw new Error(`Invalid configuration: ${name}.`); };
  const mode = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(mode)) fail('NODE_ENV');
  const port = env.PORT ?? '3000';
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) fail('PORT');
  const production = mode === 'production';
  if (!production) return { port: Number(port), production };
  let origin, database;
  try { origin = new URL(env.UNIMARKET_PUBLIC_ORIGIN); } catch { fail('UNIMARKET_PUBLIC_ORIGIN'); }
  if (origin.protocol !== 'https:' || origin.origin !== env.UNIMARKET_PUBLIC_ORIGIN) fail('UNIMARKET_PUBLIC_ORIGIN (canonical HTTPS origin required)');
  try { database = new URL(env.DATABASE_URL); } catch { fail('DATABASE_URL'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !database.hostname || database.pathname.length < 2 || !database.username) fail('DATABASE_URL');
  try { verificationKey(env); } catch { fail('UNIMARKET_CODE_SECRET'); }
  // Detect obvious placeholders; entropy itself cannot be proven by validation.
  if (new Set(env.UNIMARKET_CODE_SECRET.toLowerCase()).size < 8) fail('UNIMARKET_CODE_SECRET (generate a random key)');
  try { if (mailMode(env) !== 'email') fail('email delivery'); } catch { fail('email delivery'); }
  const proxyMode = env.UNIMARKET_PROXY_MODE;
  if (!['local', 'render'].includes(proxyMode)) fail('UNIMARKET_PROXY_MODE (local or render required)');
  if (proxyMode === 'render' && (env.RENDER !== 'true' || !env.PORT)) fail('Render runtime (RENDER and PORT required)');
  // A pre-provisioned directory outside the repository and public tree.
  // Persistence is an operational requirement, not something stat can prove.
  let uploadDir;
  try {
    if (!env.UNIMARKET_UPLOAD_DIR || !path.isAbsolute(env.UNIMARKET_UPLOAD_DIR)) fail('UNIMARKET_UPLOAD_DIR');
    uploadDir = filesystem.realpathSync(env.UNIMARKET_UPLOAD_DIR);
    const repo = filesystem.realpathSync(root);
    const relative = path.relative(repo, uploadDir);
    const reverse = path.relative(uploadDir, repo);
    const inside = p => p === '' || (!path.isAbsolute(p) && p !== '..' && !p.startsWith('..' + path.sep));
    if (inside(relative) || inside(reverse) || !filesystem.statSync(uploadDir).isDirectory()) fail('UNIMARKET_UPLOAD_DIR');
    filesystem.accessSync(uploadDir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
  } catch { fail('UNIMARKET_UPLOAD_DIR (existing writable directory outside repository required)'); }
  return { production, port: Number(port), host: proxyMode === 'render' ? '0.0.0.0' : '127.0.0.1', origin: origin.origin, uploadDir, ...(proxyMode === 'render' ? { proxyMode } : {}) };
}

// The local TLS proxy MUST overwrite these headers, not append client values.
// Render mode is a staging candidate for isolated public-only Render ingress.
// Public Cloudflare ingress protects CF-Connecting-IP from caller substitution.
// Free Render services cannot receive private-network traffic. Do not use this
// contract with untrusted private ingress. XFF membership is consistency only,
// not proof of trust; never select a client by its position in the chain.
// No global Express trust proxy setting: trust applies only at this boundary.
const validAddress = value => typeof value === 'string' && !value.includes('%') && isIP(value) !== 0;
function renderClientAddress(req) {
  const forwarded = req.get('x-forwarded-for');
  const edge = req.get('cf-connecting-ip');
  if (!validAddress(edge) || typeof forwarded !== 'string' || forwarded.length > 1024) return null;
  const chain = forwarded.split(',').map(value => value.trim());
  if (chain.length > 16 || !chain.every(validAddress) || !chain.includes(edge)) return null;
  return edge;
}
function productionBoundary(config) {
  const host = config.production ? new URL(config.origin).host : null;
  return (req, res, next) => {
    if (!config.production) return next();
    const peer = req.socket?.remoteAddress;
    const render = config.proxyMode === 'render';
    const address = render ? renderClientAddress(req) : req.get('x-forwarded-for');
    const peerAllowed = render ? validAddress(peer) : ['127.0.0.1', '::ffff:127.0.0.1'].includes(peer);
    if (!peerAllowed || req.get('x-forwarded-proto') !== 'https' ||
        req.get('host')?.toLowerCase() !== host || !validAddress(address)) {
      return res.status(403).json({ error: 'Invalid secure proxy request.' });
    }
    req.unimarketClientAddress = address;
    next();
  };
}
module.exports = { validateConfig, productionBoundary };
