'use strict';
const { validId } = require('./safety-rules');
const fs = require('node:fs/promises');
const path = require('node:path');
const PHOTO_PREFIX = '/api/listings/photo-files/';
const SAFE_FILENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const failure = (message, status = 400) => Object.assign(new Error(message), { status });

function parsePhotoEdit(raw, newCount) {
  let manifest;
  try { manifest = typeof raw === 'string' ? JSON.parse(raw) : null; } catch { /* reject */ }
  const validIds = ids => Array.isArray(ids) && ids.length <= 3 && ids.every(id => typeof id === 'number' && validId(id)) && new Set(ids).size === ids.length;
  if (!manifest || !validIds(manifest.expected) || !validIds(manifest.keep) ||
      !manifest.keep.every(id => manifest.expected.includes(id)) ||
      !Number.isInteger(newCount) || newCount < 0 || manifest.keep.length + newCount > 3) {
    throw failure('Invalid photo selection. A listing can have up to three photos.');
  }
  return { expected: manifest.expected, keep: manifest.keep };
}

// Same parent-row lock as appending uploads. No stale editor can erase another edit.
async function editPhotoBatch(pool, listingId, ownerId, manifest, urls) {
  const { expected, keep } = parsePhotoEdit(JSON.stringify(manifest), urls.length);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const listing = await client.query('SELECT seller_id, status FROM listings WHERE id=$1 FOR UPDATE', [listingId]);
    if (!listing.rowCount || String(listing.rows[0].seller_id) !== String(ownerId)) throw failure('Listing not found or no longer yours.', 403);
    if (listing.rows[0].status !== 'active') throw failure('Only active listings can be edited.', 409);
    const current = (await client.query('SELECT id,url,position FROM listing_photos WHERE listing_id=$1 ORDER BY position', [listingId])).rows;
    if (current.length !== expected.length || current.some(row => !expected.includes(Number(row.id)))) throw failure('Photos changed in another session. Reload the editor and try again.', 409);
    const kept = current.filter(row => keep.includes(Number(row.id)));
    const removed = current.filter(row => !keep.includes(Number(row.id)));
    if (removed.length) await client.query('DELETE FROM listing_photos WHERE listing_id=$1 AND id=ANY($2::int[])', [listingId, removed.map(row => row.id)]);
    const occupied = new Set(kept.map(row => Number(row.position)));
    const free = [1, 2, 3].filter(position => !occupied.has(position));
    const saved = [...kept];
    for (let i = 0; i < urls.length; i++) {
      const result = await client.query('INSERT INTO listing_photos (listing_id,url,position) VALUES ($1,$2,$3) RETURNING id,url,position', [listingId, urls[i], free[i]]);
      saved.push(result.rows[0]);
    }
    await client.query('COMMIT');
    return { photos: saved.sort((a,b) => a.position-b.position), removed: removed.map(row => row.url) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

function uploadedFilename(url) {
  if (typeof url !== 'string' || !url.startsWith(PHOTO_PREFIX)) return null;
  const name = url.slice(PHOTO_PREFIX.length);
  return SAFE_FILENAME.test(name) ? name : null;
}
async function photoIsReferenced(pool, url) {
  const result = await pool.query('SELECT 1 FROM listing_photos WHERE url=$1 LIMIT 1', [url]);
  return result.rows.length > 0;
}
// Only unlink our own generated files, after the DB commit and if unreferenced.
// A failed unlink is not a failed edit: the serving route checks references too.
async function cleanRemovedPhotos(pool, directory, urls, unlink = fs.unlink) {
  for (const url of new Set(urls)) {
    const name = uploadedFilename(url);
    if (!name) continue;
    try {
      if (!(await photoIsReferenced(pool, url))) await unlink(path.join(directory, name));
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Removed photo cleanup failed:', error.code || 'unknown');
    }
  }
}
module.exports = { parsePhotoEdit, editPhotoBatch, uploadedFilename, photoIsReferenced, cleanRemovedPhotos };
