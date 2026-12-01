'use strict';
// Explicit production environment only. Never load .env, migrate, send mail or write uploads.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { validateConfig } = require('../server/production-config');
const { startupMigrations } = require('../server/startup');
const ROOT = path.resolve(__dirname, '..');
const TABLES = Object.freeze([
  'users', 'verification_codes', 'listings', 'listing_photos', 'sessions', 'seller_ratings',
  'roommate_posts', 'conversations', 'messages', 'saved_listings', 'recently_viewed_listings',
  'notification_preferences', 'saved_searches', 'notifications', 'marketplace_deals',
  'user_blocks', 'safety_reports', 'academic_preferences', 'textbook_requests', 'buyer_reviews',
  'transaction_disputes', 'moderation_admins', 'moderation_actions', 'support_tickets',
  'account_moderation_actions'
]);

function preflightConfig(env, { mailMode, root = ROOT, checkAssets = checkRuntimeAssets } = {}) {
  if (env.NODE_ENV !== 'production' || env.UNIMARKET_INTEGRATION_MODE) {
    throw new Error('An explicit production environment is required; CI mode is not supported.');
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('TLS certificate verification must remain enabled.');
  const config = validateConfig(env, { root, mailMode: mailMode || require('../server/mail').mailMode });
  checkAssets(root);
  return config;
}

function checkRuntimeAssets(root) {
  try {
    // Loading Sharp checks native module availability on this platform.
    require('sharp');
    fs.accessSync(path.join(root, 'node_modules', '@ericblade', 'quagga2', 'dist', 'quagga.min.js'), fs.constants.R_OK);
    fs.accessSync(path.join(root, 'public', 'index.html'), fs.constants.R_OK);
  } catch {
    throw new Error('Runtime assets or native dependencies are unavailable. Run the locked installation with optional dependencies.');
  }
}

async function inspectDatabase(client, { readFile = fs.readFileSync } = {}) {
  await client.query('BEGIN READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const { rows } = await client.query(`SELECT name, CASE WHEN to_regclass('public.' || name) IS NULL THEN false
      ELSE has_table_privilege(to_regclass('public.' || name), 'SELECT') END AS readable
      FROM unnest($1::text[]) AS t(name)`, [TABLES]);
    if (rows.length !== TABLES.length || rows.some(row => !row.readable)) {
      throw new Error('Required application tables are missing or unreadable. Review the target schema and role.');
    }
    const ledger = await client.query("SELECT to_regclass('public.unimarket_schema_migrations') IS NOT NULL AS present");
    let pending = startupMigrations.length;
    if (ledger.rows[0].present) {
      const recorded = await client.query('SELECT filename, checksum FROM public.unimarket_schema_migrations');
      const known = new Map(startupMigrations.map(file => [file, createHash('sha256').update(
        readFile(path.join(ROOT, 'db', file), 'utf8').replace(/\r\n/g, '\n')).digest('hex')]));
      for (const row of recorded.rows) {
        if (known.get(row.filename) !== row.checksum) {
          throw new Error('Migration ledger is incompatible with this release. Review migration history before startup or rollback.');
        }
        pending--;
      }
    }
    return { pending };
  } finally {
    await client.query('ROLLBACK');
  }
}

async function main(args = process.argv.slice(2), env = process.env, log = console) {
  if (args.length !== 1 || !['--config-only', '--database'].includes(args[0])) {
    log.error('Usage: node scripts/deployment-preflight.js --config-only | --database');
    return 1;
  }
  try {
    preflightConfig(env);
  } catch (error) {
    // Never print raw environment values or dependency/provider exceptions.
    const message = error.message || '';
    log.error(message.startsWith('Invalid configuration:') ? message :
      'Production configuration preflight failed. Check the documented environment and runtime assets.');
    return 1;
  }
  log.log('PASS production configuration and runtime assets (no delivery or durability proof)');
  if (args[0] === '--config-only') {
    log.log('Database verification not requested.');
    return 0;
  }
  let client;
  try {
    const { Client } = require('pg');
    client = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 8000 });
    await client.connect();
    const { pending } = await inspectDatabase(client);
    log.log(`PASS read-only database inventory and migration checks; pending registered migrations: ${pending}`);
    return 0;
  } catch {
    log.error('Database preflight failed. Check connectivity, table permissions and migration ledger; no migrations were run.');
    return 1;
  } finally {
    if (client) await client.end().catch(() => {});
  }
}
if (require.main === module) main().then(code => { process.exitCode = code; }).catch(() => { process.exitCode = 1; });
module.exports = { preflightConfig, inspectDatabase, TABLES, main };
