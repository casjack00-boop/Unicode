'use strict';
// Offline development backup and isolated restore drill. Never restores over an existing database.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomBytes } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { uploadedFilename } = require('../server/photo-edit');
const ROOT = path.resolve(__dirname, '..');
const SOURCE = 'unimarket_stabilisation';
const PREFIX = '/api/listings/photo-files/';
const TABLES = ['users', 'listings', 'listing_photos', 'roommate_posts', 'conversations', 'messages', 'marketplace_deals', 'unimarket_schema_migrations'];
const SAFE_DB = /^unimarket_restore_[0-9a-f]{16}$/;
const HASH = /^[0-9a-f]{64}$/;
const fail = message => { throw new Error(message); };

function localConfig(env) {
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { fail('A valid local DATABASE_URL is required.'); }
  if (env.NODE_ENV !== 'development' || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== `/${SOURCE}` ||
      !url.username || url.search || url.hash) fail('Recovery is restricted to the local development stabilisation database.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return { host, port: url.port || '5432', user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
}
function toolEnv(config, env = process.env) {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !/^PG/i.test(key) && !/^(DATABASE_URL|UNIMARKET_CODE_SECRET)$/i.test(key)));
  return { ...clean, PGHOST: config.host, PGPORT: config.port, PGUSER: config.user, PGPASSWORD: config.password, PGSSLMODE: 'disable', PGCONNECT_TIMEOUT: '5' };
}
function runTool(tool, args, config) {
  const result = spawnSync(tool, args, { env: toolEnv(config), encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) fail(`${tool} failed (${result.error?.code || result.status || 'unknown'}). Check PostgreSQL tools, permissions and version compatibility.`);
  return result.stdout.trim();
}
function sql(config, db, query, run = runTool) {
  if (![SOURCE, 'postgres'].includes(db) && !SAFE_DB.test(db)) fail('Unsafe database target.');
  return run('psql', ['-X', '-A', '-t', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '--dbname', db, '-c', query], config);
}
function assertOffline(config, run = runTool) {
  const other = sql(config, SOURCE, 'SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type=\'client backend\'', run);
  if (other !== '0') fail('Other database clients are connected. Stop UniMarket and close other database clients before backing up.');
}
function readMetadata(config, db, run = runTool) {
  const counts = TABLES.map(name => `'${name}', (SELECT count(*) FROM public.${name})`).join(', ');
  return JSON.parse(sql(config, db, `SELECT json_build_object('counts',json_build_object(${counts}), 'urls', COALESCE((SELECT json_agg(url ORDER BY url) FROM (SELECT DISTINCT url FROM public.listing_photos) p), '[]'::json))`, run));
}
function uploadNames(urls) {
  if (!Array.isArray(urls)) fail('Invalid photo references.');
  const names = new Set();
  for (const url of urls) {
    if (typeof url !== 'string') fail('Invalid photo reference.');
    if (url.startsWith(PREFIX)) {
      const name = uploadedFilename(url);
      if (!name) fail('Invalid uploaded photo reference.');
      names.add(name);
    } else if (!/^\/images\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|webp|svg)$/i.test(url)) {
      fail('Unrecognised photo reference. Resolve it before backing up.');
    }
  }
  return [...names].sort();
}
async function fileHash(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) fail('Backup files must be ordinary files.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function copyFile(source, destination) {
  const expected = await fileHash(source);
  await fs.copyFile(source, destination, require('node:fs').constants.COPYFILE_EXCL);
  if (await fileHash(destination) !== expected) fail('Photo copy integrity check failed.');
  return expected;
}
function validateManifest(manifest) {
  if (!manifest || manifest.version !== 1 || manifest.source !== SOURCE || (typeof manifest.dumpHash !== 'string' || !HASH.test(manifest.dumpHash)) ||
      !manifest.metadata || !manifest.metadata.counts || !Array.isArray(manifest.metadata.urls) ||
      !manifest.photos || typeof manifest.photos !== 'object' || Array.isArray(manifest.photos)) fail('Invalid backup manifest.');
  const keys = Object.keys(manifest.metadata.counts).sort();
  if (JSON.stringify(keys) !== JSON.stringify([...TABLES].sort()) ||
      keys.some(key => !Number.isSafeInteger(manifest.metadata.counts[key]) || manifest.metadata.counts[key] < 0)) fail('Invalid backup record counts.');
  const names = uploadNames(manifest.metadata.urls);
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(manifest.photos).sort()) || names.some(name => typeof manifest.photos[name] !== 'string' || !HASH.test(manifest.photos[name]))) fail('Invalid backup photo inventory.');
  return names;
}
async function verifyBackup(directory) {
  const manifestPath = path.join(directory, 'manifest.json');
  await fileHash(manifestPath); // Reject non-regular manifest files.
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const names = validateManifest(manifest);
  if (await fileHash(path.join(directory, 'database.dump')) !== manifest.dumpHash) fail('Database archive checksum mismatch.');
  const uploads = path.join(directory, 'uploads');
  if (!(await fs.lstat(uploads)).isDirectory()) fail('Invalid backup upload directory.');
  if (JSON.stringify((await fs.readdir(uploads)).sort()) !== JSON.stringify(names)) fail('Backup photo inventory mismatch.');
  for (const name of names) if (await fileHash(path.join(uploads, name)) !== manifest.photos[name]) fail('Photo checksum mismatch.');
  return manifest;
}
function sameMetadata(a, b) {
  return TABLES.every(name => a.counts[name] === b.counts[name]) && JSON.stringify(a.urls) === JSON.stringify(b.urls);
}
async function backup({ config, base, uploads, run = runTool }) {
  assertOffline(config, run);
  const metadata = readMetadata(config, SOURCE, run);
  const names = uploadNames(metadata.urls);
  const temp = await fs.mkdtemp(path.join(base, '.incomplete-'));
  try {
    await fs.mkdir(path.join(temp, 'uploads'), { mode: 0o700 });
    run('pg_dump', ['-w', '--format=custom', '--no-owner', '--no-acl', '--dbname', SOURCE, '--file', path.join(temp, 'database.dump')], config);
    const photos = {};
    for (const name of names) photos[name] = await copyFile(path.join(uploads, name), path.join(temp, 'uploads', name));
    assertOffline(config, run);
    if (!sameMetadata(metadata, readMetadata(config, SOURCE, run))) fail('Database records changed during backup. Stop all writers and retry.');
    const manifest = { version: 1, source: SOURCE, createdAt: new Date().toISOString(), metadata, dumpHash: await fileHash(path.join(temp, 'database.dump')), photos };
    await fs.writeFile(path.join(temp, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await verifyBackup(temp);
    const target = path.join(base, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(8).toString('hex')}`);
    await fs.rename(temp, target);
    return target;
  } catch (error) { await fs.rm(temp, { recursive: true, force: true }); throw error; }
}
async function restoreDrill({ config, directory, base, run = runTool, log = console.log }) {
  const manifest = await verifyBackup(directory);
  const name = `unimarket_restore_${randomBytes(8).toString('hex')}`;
  const output = await fs.mkdtemp(path.join(base, 'drill-'));
  await fs.mkdir(path.join(output, 'uploads'), { mode: 0o700 });
  for (const photo of Object.keys(manifest.photos)) {
    const hash = await copyFile(path.join(directory, 'uploads', photo), path.join(output, 'uploads', photo));
    if (hash !== manifest.photos[photo]) fail('Restored photo checksum mismatch.');
  }
  // CREATE fails if the random target already exists. No --clean, --create or DROP commands.
  sql(config, 'postgres', `CREATE DATABASE "${name}" TEMPLATE template0`, run);
  log(`Created isolated database: ${name}`);
  log(`Isolated recovery files: ${output}`);
  run('pg_restore', ['-w', '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl', '--dbname', name, path.join(directory, 'database.dump')], config);
  if (!sameMetadata(manifest.metadata, readMetadata(config, name, run))) fail('Restored database record counts or photo references differ.');
  await fs.writeFile(path.join(output, 'recovery.json'), JSON.stringify({ database: name, backup: directory }, null, 2), { flag: 'wx', mode: 0o600 });
  log('PASS isolated restore matches database record counts and photo references');
  log(`PASS recovered uploaded photos match their original SHA-256 checksums (${Object.keys(manifest.photos).length} files)`);
  return { name, output };
}
async function main() {
  require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });
  const config = localConfig(process.env);
  const args = process.argv.slice(2);
  if (!((args.length === 2 && args[0] === 'backup' && args[1] === '--offline') || (args.length === 2 && args[0] === 'drill'))) fail('Usage: node scripts/recovery.js backup --offline OR node scripts/recovery.js drill <trusted backup directory>');
  const base = path.join(os.homedir(), 'UniMarket-backups');
  await fs.mkdir(base, { recursive: true, mode: 0o700 });
  if (args[0] === 'backup') {
    const directory = await backup({ config, base, uploads: process.env.UNIMARKET_UPLOAD_DIR ? path.resolve(process.env.UNIMARKET_UPLOAD_DIR) : path.join(ROOT, 'uploads') });
    console.log('PASS database archive and referenced uploaded photos verified');
    console.log(`Referenced uploaded photos: ${Object.keys((await verifyBackup(directory)).photos).length}`);
    console.log(`Backup: ${directory}`);
  } else {
    await restoreDrill({ config, directory: path.resolve(args[1]), base });
  }
}
if (require.main === module) main().catch(error => {
  // System errors can include paths; never print connection strings, SQL, or tool stderr.
  console.error('Recovery failed:', error.code || (error instanceof SyntaxError ? 'Invalid manifest or database metadata.' : error.message));
  process.exitCode = 1;
});
module.exports = { localConfig, toolEnv, uploadNames, validateManifest, verifyBackup, backup, restoreDrill, SOURCE, TABLES };
