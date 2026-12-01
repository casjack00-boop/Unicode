'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {normalisePhoto} = require('../server/photo-validation');
const image = (width = 32, height = 16) => sharp({create:{width,height,channels:3,background:'#456789'}});
for (const format of ['jpeg','png','webp']) {
  test(`real ${format} image is decoded and safely re-encoded as WebP`, async () => {
    const input = await image().toFormat(format).toBuffer();
    const output = await normalisePhoto(input, `image/${format}`);
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format,'webp'); assert.equal(metadata.width,32); assert.equal(metadata.height,16);
  });
}
test('real decoder rejects fake JPEG signature and mismatched MIME', async () => {
  await assert.rejects(normalisePhoto(Buffer.from('ffd8ff000000000000000000','hex'),'image/jpeg'),{status:400});
  await assert.rejects(normalisePhoto(await image().png().toBuffer(),'image/jpeg'),{status:400});
});
test('real decoder honours EXIF orientation and strips EXIF metadata', async () => {
  const input = await image().jpeg().withMetadata({orientation:6}).toBuffer();
  assert.ok((await sharp(input).metadata()).exif);
  const output = await normalisePhoto(input,'image/jpeg'); const metadata = await sharp(output).metadata();
  assert.equal(metadata.width,16); assert.equal(metadata.height,32); assert.equal(metadata.exif,undefined); assert.equal(metadata.orientation,undefined);
});
test('real decoder resizes large valid images and rejects excessively wide images', async () => {
  const output = await normalisePhoto(await image(3200,64).png().toBuffer(),'image/png');
  assert.equal((await sharp(output).metadata()).width,2560);
  await assert.rejects(normalisePhoto(await image(9000,16).png().toBuffer(),'image/png'),{status:400});
});
