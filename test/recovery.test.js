'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { localConfig, toolEnv, uploadNames, validateManifest, verifyBackup, backup, restoreDrill, SOURCE, TABLES } = require('../scripts/recovery');
const config = { host: 'localhost', port: '5432', user: 'postgres', password: 'test-secret' };
const photo = '12345678-1234-1234-1234-123456789abc.webp';
const url = `/api/listings/photo-files/${photo}`;
const metadata = { counts: Object.fromEntries(TABLES.map(t => [t, 1])), urls: [url, '/images/listings/calculus.jpg'].sort() };
function runner({ busy = false, change = false } = {}) {
  const calls = [];
  let reads = 0;
  const run = (tool, args) => {
    calls.push({ tool, args });
    if (tool === 'pg_dump') { fsSync.writeFileSync(args[args.indexOf('--file') + 1], 'archive'); return ''; }
    if (tool === 'pg_restore') return '';
    const q = args.at(-1);
    if (q.includes('pg_stat_activity')) return busy ? '1' : '0';
    if (q.startsWith('CREATE DATABASE')) return '';
    if (q.includes('json_build_object')) {
      reads++;
      return JSON.stringify(change && reads > 1 ? { ...metadata, counts: { ...metadata.counts, users: 2 } } : metadata);
    }
    throw new Error('Unexpected query');
  };
  return { run, calls };
}
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'um-recovery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const base = path.join(root, 'backups'), uploads = path.join(root, 'uploads');
  await fs.mkdir(base); await fs.mkdir(uploads);
  await fs.writeFile(path.join(uploads, photo), 'photo bytes');
  await fs.writeFile(path.join(uploads, 'orphan.webp'), 'do not preserve removed photos');
  return { base, uploads, config };
}
test('recovery accepts only the local development stabilisation database', () => {
  const env = { NODE_ENV: 'development', DATABASE_URL: `postgres://postgres:a%40b@localhost:5432/${SOURCE}` };
  assert.equal(localConfig(env).password, 'a@b');
  for (const url of ['postgres://u:p@remote.example/unimarket_stabilisation', 'postgres://u:p@localhost/postgres', `postgres://u:p@localhost/${SOURCE}?host=elsewhere`]) assert.throws(() => localConfig({ ...env, DATABASE_URL: url }), /restricted/);
  assert.throws(() => localConfig({ ...env, NODE_ENV: 'production' }), /restricted/);
});
test('PostgreSQL child environment cannot override the intended connection and omits application secrets', () => {
  const env = toolEnv(config, { PATH: 'tools', PGHOSTADDR: 'remote', PGOPTIONS: '-c x=y', PGPASSWORD: 'wrong', DATABASE_URL: 'private', UNIMARKET_CODE_SECRET: 'secret' });
  assert.equal(env.PGPASSWORD, config.password);
  assert.equal(env.PGHOST, 'localhost');
  for (const key of ['PGHOSTADDR', 'PGOPTIONS', 'DATABASE_URL', 'UNIMARKET_CODE_SECRET']) assert.equal(env[key], undefined);
});
test('only referenced generated uploads are included, duplicates collapse and unsafe URLs fail closed', () => {
  assert.deepEqual(uploadNames([url, url, '/images/listings/calculus.jpg']), [photo]);
  for (const bad of ['/api/listings/photo-files/../secret.webp', '/api/listings/photo-files/x.webp', '/images/../secret.png', 'https://external.example/image.png']) assert.throws(() => uploadNames([bad]));
});
test('backup publishes a verified archive and only referenced photos, without writing to the source', async t => {
  const f = await fixture(t), mock = runner();
  const dir = await backup({ ...f, run: mock.run });
  const manifest = await verifyBackup(dir);
  assert.deepEqual(manifest.metadata, metadata);
  assert.deepEqual(await fs.readdir(path.join(dir, 'uploads')), [photo]);
  assert.equal(await fs.readFile(path.join(f.uploads, 'orphan.webp'), 'utf8'), 'do not preserve removed photos');
  assert.ok(mock.calls.every(c => c.tool === 'pg_dump' || c.args.at(-1).startsWith('SELECT')));
  assert.ok(mock.calls.every(c => !c.args.includes(config.password)));
});
test('backup refuses active database clients and incomplete or missing photo backups are not published', async t => {
  const f = await fixture(t);
  await assert.rejects(backup({ ...f, run: runner({ busy: true }).run }), /Other database clients/);
  await assert.rejects(backup({ ...f, run: runner({ change: true }).run }), /changed during backup/);
  await fs.unlink(path.join(f.uploads, photo));
  await assert.rejects(backup({ ...f, run: runner().run }));
  assert.deepEqual(await fs.readdir(f.base), []);
});
test('corrupt files and invalid inventories are rejected before a database is created', async t => {
  const f = await fixture(t), mock = runner();
  const dir = await backup({ ...f, run: mock.run });
  const manifest = await verifyBackup(dir);
  assert.throws(() => validateManifest({ ...manifest, photos: { '../bad': 'a'.repeat(64) } }), /inventory/);
  await fs.writeFile(path.join(dir, 'uploads', photo), 'corrupted');
  const restore = runner();
  await assert.rejects(restoreDrill({ ...f, directory: dir, run: restore.run, log() {} }), /checksum/);
  assert.equal(restore.calls.length, 0);
  await fs.writeFile(path.join(dir, 'database.dump'), 'corrupted');
  await assert.rejects(verifyBackup(dir), /archive checksum/);
});
test('restore uses a fresh randomly named database and separate upload directory; never cleans or overwrites source', async t => {
  const f = await fixture(t), mock = runner();
  const dir = await backup({ ...f, run: mock.run });
  const restore = runner();
  const result = await restoreDrill({ ...f, directory: dir, run: restore.run, log() {} });
  assert.match(result.name, /^unimarket_restore_[0-9a-f]{16}$/);
  const [create, load, verify] = restore.calls;
  assert.equal(create.args[create.args.indexOf('--dbname') + 1], 'postgres');
  assert.equal(create.args.at(-1), `CREATE DATABASE "${result.name}" TEMPLATE template0`);
  assert.equal(load.args[load.args.indexOf('--dbname') + 1], result.name);
  assert.equal(verify.args[verify.args.indexOf('--dbname') + 1], result.name);
  assert.ok(load.args.includes('--single-transaction') && load.args.includes('--exit-on-error'));
  assert.ok(!load.args.includes('--clean') && !load.args.includes('--create'));
  assert.equal(await fs.readFile(path.join(result.output, 'uploads', photo), 'utf8'), 'photo bytes');
  assert.notEqual(result.output, dir);
});
