'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { signature, normalisePhoto, uploadSlots, savePhotoBatch, MAX_FILE_SIZE, MAX_PIXELS } = require('../server/photo-validation');
const jpeg = Buffer.from('ffd8ff000000000000000000', 'hex');
const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
const webp = Buffer.from('524946460000000057454250', 'hex');
function fake(meta = {}, failure = false) {
  const calls = [];
  const chain = { async metadata() { return { format: 'jpeg', width: 3000, height: 1000, ...meta }; },
    autoOrient() { calls.push('orient'); return this; }, resize(opts) { calls.push(opts); return this; },
    webp(opts) { calls.push(opts); return this; }, async toBuffer() { if (failure) throw Error('decoder error'); return webp; } };
  return { calls, decoder(input, options) { calls.push(options); return chain; } };
}
test('photo signatures distinguish allowed raster formats and reject short or arbitrary content', () => {
  assert.equal(signature(jpeg), 'jpeg'); assert.equal(signature(png), 'png'); assert.equal(signature(webp), 'webp');
  for (const input of [null, Buffer.from('FFD8FF'), Buffer.from('<svg onload="x">'), jpeg.subarray(0, 3)]) assert.equal(signature(input), null);
});
test('mismatched MIME, unknown MIME and oversized input are rejected before decoding', async () => {
  const noDecoder = () => assert.fail('must not decode');
  for (const [input, mime] of [[jpeg, 'image/png'], [png, 'image/svg+xml'], [jpeg, 'constructor'], [Buffer.alloc(MAX_FILE_SIZE + 1), 'image/jpeg']]) await assert.rejects(normalisePhoto(input, mime, noDecoder), { status: 400 });
});
test('pixel limit, dimension limit, multi-page and decoded format are checked before encoding', async () => {
  for (const meta of [{width: 6000, height: 5000}, {width: 8193, height: 1}, {width: 0}, {pages: 2}, {format: 'png'}]) {
    const f = fake(meta); await assert.rejects(normalisePhoto(jpeg, 'image/jpeg', f.decoder), {status: 400});
    assert.equal(f.calls.length, 1);
  }
});
test('normalisation uses bounded strict decoding, orientation, resizing and WebP encoding', async () => {
  const f = fake(); assert.deepEqual(await normalisePhoto(jpeg, 'image/jpeg', f.decoder), webp);
  assert.deepEqual(f.calls, [{limitInputPixels: MAX_PIXELS, failOn:'warning', pages:1}, 'orient', {width:2560,height:2560,fit:'inside',withoutEnlargement:true}, {quality:85}]);
});
test('header-only and pixel decoding failures return safe validation errors', async () => {
  await assert.rejects(normalisePhoto(jpeg, 'image/jpeg', () => { throw Error('internal details'); }), {status:400});
  await assert.rejects(normalisePhoto(jpeg, 'image/jpeg', fake({}, true).decoder), {status:400});
});
test('upload slots bound concurrent batches and release only once', () => {
  const acquire = uploadSlots(2); const a = acquire(), b = acquire(); assert.equal(acquire(), null);
  a(); a(); const c = acquire(); assert.equal(acquire(), null); b(); c(); assert.equal(typeof acquire(), 'function');
});
async function directory(t) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'unimarket-photo-')); t.after(() => fs.rm(dir, {recursive:true,force:true})); return dir; }
test('only processed bytes and generated names reach disk, then URLs reach database', async t => {
  const dir = await directory(t); let count = 0;
  const urls = await savePhotoBatch({files:[{buffer:jpeg,mimetype:'image/jpeg',originalname:'../../secret.txt'}],directory:dir,prefix:'/photos', normalise:async () => webp,store:async urls => { count++; return urls; }});
  assert.equal(count,1); assert.match(urls[0], /^\/photos\/[a-f0-9-]{36}\.webp$/);
  assert.deepEqual(await fs.readFile(path.join(dir,path.basename(urls[0]))),webp);
  assert.equal((await fs.readdir(dir)).length,1);
});
test('invalid second photo removes the first and does not touch the database', async t => {
  const dir = await directory(t); let n = 0;
  await assert.rejects(savePhotoBatch({files:[{buffer:jpeg},{buffer:png}],directory:dir,prefix:'/photos',normalise:async () => {if (++n===2) throw Error('invalid photo'); return webp;},store:async () => assert.fail('must not store')}),/invalid photo/);
  assert.deepEqual(await fs.readdir(dir),[]);
});
test('database failure cleans up the whole new file batch but leaves existing files', async t => {
  const dir = await directory(t); await fs.writeFile(path.join(dir,'existing.jpg'),jpeg);
  await assert.rejects(savePhotoBatch({files:[{},{}],directory:dir,prefix:'/photos',normalise:async () => webp,store:async () => {throw Error('database failure');}}),/database failure/);
  assert.deepEqual(await fs.readdir(dir),['existing.jpg']);
});
