'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_PIXELS = 25_000_000;
const MAX_SIDE = 8192;
const OUTPUT_SIDE = 2560;
const MIME_FORMATS = new Map([['image/jpeg', 'jpeg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function imageError(message) { return Object.assign(new Error(message), { status: 400 }); }
function signature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'jpeg';
  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
async function normalisePhoto(buffer, mime, decoder = require('sharp')) {
  const expected = MIME_FORMATS.get(mime);
  if (!expected || !Buffer.isBuffer(buffer) || buffer.length > MAX_FILE_SIZE || signature(buffer) !== expected) {
    throw imageError('Only valid JPG, PNG or WEBP images of 5 MB or smaller are allowed.');
  }
  let image, metadata;
  try {
    image = decoder(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'warning', pages: 1 });
    metadata = await image.metadata();
  } catch {
    throw imageError('The photo is damaged, unsupported or exceeds the image size limit.');
  }
  const { width, height, format, pages } = metadata;
  if (format !== expected || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS || (pages || 1) > 1) {
    throw imageError('Use a still JPG, PNG or WEBP image with at most 25 megapixels and 8192 pixels on either side.');
  }
  let output;
  try {
    // Decode actual pixels, honour camera orientation, reduce size, and strip metadata.
    // Only the newly encoded WebP bytes will ever be saved or served.
    output = await image.autoOrient().resize({ width: OUTPUT_SIDE, height: OUTPUT_SIDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch {
    throw imageError('The photo could not be decoded. Please try another image.');
  }
  if (!Buffer.isBuffer(output) || signature(output) !== 'webp' || output.length > MAX_FILE_SIZE) throw imageError('The processed photo exceeds the supported size.');
  return output;
}
// Bound simultaneous multipart buffers and image decoding per process.
function uploadSlots(max = 2) {
  let active = 0;
  return () => {
    if (active >= max) return null;
    active++;
    let released = false;
    return () => { if (!released) { released = true; active--; } };
  };
}
async function savePhotoBatch({ files, directory, prefix, store, normalise = normalisePhoto }) {
  const saved = [];
  try {
    for (const file of files) {
      const output = await normalise(file.buffer, file.mimetype);
      const name = `${randomUUID()}.webp`;
      const filePath = path.join(directory, name);
      const handle = await fs.open(filePath, 'wx', 0o600);
      saved.push({ path: filePath, url: `${prefix}/${name}` });
      try { await handle.writeFile(output); } finally { await handle.close(); }
    }
    return await store(saved.map(file => file.url));
  } catch (error) {
    await Promise.all(saved.map(file => fs.unlink(file.path).catch(err => {
      if (err.code !== 'ENOENT') console.error('Photo cleanup failed:', err.code || 'unknown');
    })));
    throw error;
  }
}
module.exports = { MAX_FILE_SIZE, MAX_PIXELS, MAX_SIDE, OUTPUT_SIDE, MIME_FORMATS, signature, normalisePhoto, uploadSlots, savePhotoBatch };
