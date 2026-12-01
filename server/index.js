// The CI child is explicitly guarded and never loads a developer's dotenv.
const ciMode = process.env.UNIMARKET_INTEGRATION_MODE === 'ci';
let ciConfig;
if (ciMode) {
  try {
    ciConfig = require('../scripts/integration-environment').validateIntegrationEnvironment(process.env, { http: true });
    if (!ciConfig.ci || typeof process.send !== 'function') throw new Error('CI child required.');
  } catch {
    console.error('Invalid CI server configuration.');
    process.exit(1);
  }
} else {
  require('dotenv').config();
}
const path = require('path');
const { validateConfig, productionBoundary } = require('./production-config');
let config;
try {
  config = validateConfig(process.env, { mailMode: require('./mail').mailMode });
} catch (error) {
  // Validation errors name the setting, never its value.
  console.error(error.message.startsWith('Invalid configuration:') ? error.message : 'Unable to initialise configuration.');
  process.exit(1);
}
if (config.production) process.env.UNIMARKET_UPLOAD_DIR = config.uploadDir;

const express = require('express');
const cookieParser = require('cookie-parser');
const pool = require('./db');
const authRoutes = require('./routes/auth');
const listingsRoutes = require('./routes/listings');
const photoRoutes = require('./routes/photos');
const ratingRoutes = require('./routes/ratings');
const profileRoutes = require('./routes/profiles');
const messageRoutes = require('./routes/messages');
const bookRoutes = require('./routes/books');
const roommateRoutes = require('./routes/roommates');

const app = express();
const { sameOriginWrite, securityHeaders, noStore, requestError } = require('./http-security');
app.disable('x-powered-by');
app.use(securityHeaders);
app.use('/api', noStore);
app.use(productionBoundary(config));
app.use('/api', sameOriginWrite);

// Let the server read JSON sent from the app
app.use(express.json({ limit: '100kb', strict: true, inflate: false }));

// Let the server read cookies (the login ticket)
app.use(cookieParser());

// Sign-up and login routes live at /api/auth/...
app.use('/api/auth', authRoutes);
// Photos go first so /api/listings/photo-files/... isn't mistaken for a listing id
app.use('/api/listings', photoRoutes);
app.use('/api/listings', listingsRoutes);
// Seller ratings
app.use('/api/sellers', ratingRoutes);

app.use('/api/profiles', profileRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/books', bookRoutes);
app.use('/api/roommates', roommateRoutes);
app.use('/api/discovery', require('./routes/discovery'));
app.use('/api/transactions', require('./routes/transactions'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/safety', require('./routes/safety'));
app.use('/api/academic', require('./routes/academic'));
app.use('/api/reputation', require('./routes/reputation'));
app.use('/api/support', require('./routes/support'));
 

// Serve the app's pages (HTML, CSS, JavaScript) from the public folder
app.use(express.static(path.join(__dirname, '..', 'public')));
// Serve the Quagga2 barcode recognition library
app.get('/vendor/quagga.min.js', (req, res) => {
  res.sendFile(path.join(
    __dirname,
    '..',
    'node_modules',
    '@ericblade',
    'quagga2',
    'dist',
    'quagga.min.js'
  ));
});

// Preserve the development/CI count; production exposes only readiness.
app.get('/api/health', require('./health').healthHandler(pool, config));

// Unknown API routes and parser/handler failures have consistent, safe responses.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use(requestError);

// Complete required database migrations before accepting requests.
const { port } = config;
const host = ciMode ? '127.0.0.1' : config.host;
const { startReservationExpiry } = require('./reservation-expiry');
const { startServer } = require('./startup');

const { startAuthMaintenance } = require('./auth-maintenance');
const { runService } = require('./lifecycle');

const service = runService({ pool, start: async ({ registerStop, signal }) => {
  if (ciMode) await require('../scripts/integration-environment').verifyIntegrationDatabase(pool, ciConfig);
  return startServer({
    app, pool, port, host, startReservationExpiry, startAuthMaintenance, registerStop, signal
  });
} });
// Only the supervised child can announce that its own listener is ready.
if (ciMode) service.ready.then(server => {
  if (server?.listening && process.connected) {
    process.send({ type: 'unimarket-ci-ready' }, error => {
      if (error) void service.shutdown('CI readiness failed', true);
      if (process.connected) process.disconnect();
    });
  }
}).catch(() => {}); // runService handles startup failure.
