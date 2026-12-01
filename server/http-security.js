'use strict';
const SAFE_METHODS = new Set(['GET','HEAD','OPTIONS']);
// Browser writes must come from the application's own origin. Non-browser
// clients without Origin remain supported; cookie authentication still applies.
function sameOriginWrite(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  const expected = process.env.UNIMARKET_PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;
  if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== expected)) {
    return res.status(403).json({ error: 'Cross-origin request refused.' });
  }
  next();
}
// Allow the fixed offline retry handler by hash so it works even without a network.
const CSP = [
  "default-src 'self'", "script-src 'self' 'sha256-iLjpQ0/ib5tGKuH9P3muAayt4wAsXMZs1k99Rm4TBrs='",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com", "img-src 'self' blob: data:",
  "connect-src 'self' blob: data:", "media-src 'self' blob:", "worker-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
  "frame-src 'none'", "form-action 'self'", "manifest-src 'self'"
].join('; ');
function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  next();
}
function noStore(req, res, next) {
  res.setHeader('Cache-Control','private, no-store');
  next();
}
// Never log raw error objects, SQL detail, parser bodies or provider messages.
function safeErrorId(error) {
  const code = error?.code;
  if (typeof code === 'string' && /^(?:[0-9A-Z]{5}|E[A-Z]{2,30}|ERR_[A-Z0-9_]{1,48})$/.test(code)) return code;
  return 'Error';
}
const errors = {
  400: 'Invalid request.', 403: 'Request refused.', 404: 'Not found.',
  405: 'Method not allowed.', 413: 'Request is too large.',
  415: 'Unsupported request format.', 429: 'Too many requests.',
  503: 'Service temporarily unavailable.'
};
function requestError(error, req, res, next) {
  // A response already in flight cannot safely be replaced with JSON.
  if (res.headersSent) { res.destroy(); return; }
  if (res.destroyed) return;
  const candidate = error?.status ?? error?.statusCode;
  const status = Number.isInteger(candidate) && Object.hasOwn(errors, candidate) ? candidate : 500;
  if (status >= 500) console.error('Request failed:', safeErrorId(error));
  res.status(status).json({ error: errors[status] || 'Something went wrong. Please try again.' });
}
function configureHttpServer(server) {
  // Bound incoming request receipt, not the duration of application handlers.
  server.headersTimeout = 15000;
  server.requestTimeout = 120000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 100;
}
module.exports={sameOriginWrite,securityHeaders,noStore,CSP,safeErrorId,requestError,configureHttpServer};
