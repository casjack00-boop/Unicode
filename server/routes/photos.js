const { safeErrorId } = require('../http-security');
/**
 * =====================================================================
 *  server/routes/photos.js  --  Dev 4: Photo uploads
 * =====================================================================
 *
 * ROUTES (all relative to where this router is mounted, /api/listings):
 *   POST /api/listings/:id/photos          Seller uploads 1-3 photos to THEIR listing
 *   GET  /api/listings/:id/photos          Anyone reads a listing's photos -> { photos: [{ id, url }] }
 *   GET  /api/listings/photo-files/:name   Serves one saved image file
 *
 * HOW IT WORKS
 *   1. Seller picks photos on the Post page; the page sends them as form data.
 *   2. We check they're logged in and own the listing (before touching the files).
 *   3. multer receives bounded image buffers; the originals never reach disk.
 *   4. Decode, resize and re-encode each photo to WebP, then save using a random
 *      filename and store its URL in the listing_photos table.
 *   5. Item Details / Browse read those URLs back and show the images.
 *
 * SECURITY RULES (from the task)
 *   - Only the logged-in seller who owns the listing can add photos.
 *   - JPG, PNG, WEBP only.  5 MB max per file.  Max 3 photos per listing.
 *   - Uploaded filenames are never used.
 *
 * ---------------------------------------------------------------------
 *  FOR CASSIDY (shared files this needs; Dev 4 has no shared-file edits otherwise)
 * ---------------------------------------------------------------------
 *   1. Run:  npm install multer      (changes package.json + package-lock.json)
 *   2. Add this line to .gitignore:  uploads/
 *   3. In the server file where the listings router is mounted
 *      (e.g. server/index.js), mount this router on the SAME path:
 *          app.use('/api/listings', require('./routes/photos'));
 *      This router only has paths like /:id/photos and /photo-files/:name,
 *      so it won't clash with the /:id route in listings.js.
 *
 *  Search this file for "(FILL-IN" to find the 6 spots that depend on how the
 *  rest of the project is written. They're all in the FILL-IN ZONE below.
 * =====================================================================
 */

const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');

const requireUser = require('../requireUser');

const router = express.Router();


/* =====================================================================
 *  FILL-IN ZONE  --  the only part that depends on the rest of the project
 * ===================================================================== */

/**
 * (FILL-IN 1: DATABASE CONNECTION)
 * Point this at the file that exports the PostgreSQL connection (the pg Pool),
 * the same one server/routes/listings.js uses. The code below calls
 * db.query('... $1 ...', [value]) and reads result.rows.
 * If listings.js imports it differently (e.g. `const { pool } = require(...)`),
 * copy that exact line here and name the result `db`.
 */
const db = require('../db');
const { storePhotoBatch } = require('../photo-storage');
const { validId } = require('../safety-rules');
const { MAX_FILE_SIZE, MIME_FORMATS, normalisePhoto, uploadSlots, savePhotoBatch } = require('../photo-validation');
const sharp = require('sharp');
const { parsePhotoEdit, editPhotoBatch, photoIsReferenced, cleanRemovedPhotos } = require('../photo-edit');
const acquireUploadSlot = uploadSlots(2);

/**
 * (FILL-IN 2: LOGGED-IN USER)
 * Return the logged-in student's id, or null/undefined if not logged in.
 * It must be the same kind of id stored as the listing's seller (FILL-IN 3).
 * Copy how the existing routes (e.g. POST /api/listings) read the login cookie:
 *   session-based:  return req.session && req.session.userId;
 *   middleware that sets req.user:  return req.user && req.user.id;
 */
function getLoggedInUserId(req) {
  // requireUser (our login check) runs first and sets req.user
  return req.user && req.user.id;
}

/**
 * (FILL-IN 3: FIND A LISTING AND ITS SELLER)
 * Return { id, ownerId } for the listing, or null if it doesn't exist.
 * Needs the real column that holds the seller's user id (schema file), e.g.:
 *
 *   const result = await db.query('SELECT id, seller_id FROM listings WHERE id = $1', [listingId]);
 *   const row = result.rows[0];
 *   return row ? { id: row.id, ownerId: row.seller_id } : null;
 */
async function findListing(listingId) {
  const result = await db.query('SELECT id, seller_id FROM listings WHERE id = $1', [listingId]);
  const row = result.rows[0];
  return row ? { id: row.id, ownerId: row.seller_id } : null;
}

/**
 * (FILL-IN 4: COUNT EXISTING PHOTOS)
 * Return how many photos this listing already has, as a JS number.
 * Needs the listing_photos column that points to the listing, e.g.:
 *
 *   const result = await db.query(
 *     'SELECT COUNT(*)::int AS count FROM listing_photos WHERE listing_id = $1', [listingId]);
 *   return result.rows[0].count;
 */
async function countPhotos(listingId) {
  const result = await db.query(
    'SELECT COUNT(*)::int AS count FROM listing_photos WHERE listing_id = $1', [listingId]);
  return result.rows[0].count;
}

/**
 * (FILL-IN 6: READ A LISTING'S PHOTOS)
 * Return ALL photos for the listing as [{ id, url }], oldest first.
 * ORDER MATTERS: the first one is the "main" photo shown on Browse cards.
 *
 *   const result = await db.query(
 *     'SELECT id, file_path AS url FROM listing_photos WHERE listing_id = $1 ORDER BY id',
 *     [listingId]);
 *   return result.rows;
 */
async function getPhotos(listingId) {
  const result = await db.query(
    'SELECT id, url FROM listing_photos WHERE listing_id = $1 ORDER BY position',
    [listingId]);
  return result.rows;
}

/* =====================  END OF FILL-IN ZONE  ======================== */


/* ---------------------------------------------------------------------
 *  SETTINGS (match the task rules)
 * ------------------------------------------------------------------- */

// Saved images go in <project root>/uploads (this file is in server/routes/).
// The folder is created automatically if missing.
const UPLOAD_DIR = process.env.UNIMARKET_UPLOAD_DIR
  ? path.resolve(process.env.UNIMARKET_UPLOAD_DIR)
  : path.join(__dirname, '..', '..', 'uploads');

// URL the browser uses to load a saved image (served by the last route below).
const PHOTO_URL_PREFIX = '/api/listings/photo-files';

const MAX_PHOTOS_PER_LISTING = 3;
// Legacy photos retain their extensions; newly uploaded photos are all WebP.
const SAFE_FILENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// The edit endpoint also accepts one bounded JSON manifest of existing photo IDs.
const photoReceiver = editing => multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: MAX_PHOTOS_PER_LISTING, fields: editing ? 1 : 0, fieldSize: 512, parts: MAX_PHOTOS_PER_LISTING + 2 },
  fileFilter: (req, file, cb) => {
    if (MIME_FORMATS.has(file.mimetype)) return cb(null, true);
    cb(new Error('INVALID_TYPE'));
  },
}).array('photos', MAX_PHOTOS_PER_LISTING);


/* ---------------------------------------------------------------------
 *  CHECKS THAT RUN BEFORE THE UPLOAD
 *  Order: logged in -> owns listing -> room left. A rejected request
 *  never writes a file to disk.
 * ------------------------------------------------------------------- */

function requireLogin(req, res, next) {
  const userId = getLoggedInUserId(req);
  if (!userId) {
    return res.status(401).json({ error: 'You must be logged in.' });
  }
  req.userId = userId;
  next();
}

async function requireListingOwner(req, res, next) {
  try {
    const listingId = validId(req.params.id);
    if (!listingId) {
      return res.status(400).json({ error: 'Invalid listing id.' });
    }

    const listing = await findListing(listingId);
    if (!listing) {
      return res.status(404).json({ error: 'Listing not found.' });
    }
    // String() on both sides so 5 and "5" count as equal.
    if (String(listing.ownerId) !== String(req.userId)) {
      return res.status(403).json({ error: 'You can only add photos to your own listings.' });
    }

    req.listing = listing;
    next();
  } catch (err) {
    console.error('Ownership check failed:', safeErrorId(err));
    res.status(500).json({ error: 'Something went wrong.' });
  }
}

async function requireRoomForPhotos(req, res, next) {
  try {
    const existing = await countPhotos(req.listing.id);
    if (existing >= MAX_PHOTOS_PER_LISTING) {
      return res
        .status(400)
        .json({ error: `This listing already has ${MAX_PHOTOS_PER_LISTING} photos.` });
    }
    req.existingPhotoCount = existing;
    next();
  } catch (err) {
    console.error('Photo count failed:', safeErrorId(err));
    res.status(500).json({ error: 'Something went wrong.' });
  }
}


/* ---------------------------------------------------------------------
 *  POST /api/listings/:id/photos   (upload)
 *  Body: multipart form data, file field(s) named "photos".
 *  Success: 201 { ok: true, photos: [{ id, url }] }
 *  Failure: 4xx/5xx { error: "message the page can show" }
 * ------------------------------------------------------------------- */
function receivePhotoBatch(editing = false) {
  const receivePhotos = photoReceiver(editing);
  return (req, res) => {
    const release = acquireUploadSlot();
    if (!release) {
      res.setHeader('Retry-After', '5');
      return res.status(429).json({ error: 'Photo uploads are busy. Please try again in a few seconds.' });
    }
    let processing = false, abandoned = false;
    const onClose = () => {
      if (!processing) { abandoned = true; release(); }
    };
    res.once('close', onClose);
    try {
      receivePhotos(req, res, async (err) => {
        processing = true;
        res.removeListener('close', onClose);
        try {
          if (abandoned || req.aborted || res.destroyed) return;
          if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Each photo must be 5 MB or smaller.' });
            if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ error: `You can upload at most ${MAX_PHOTOS_PER_LISTING} photos.` });
            if (err.message === 'INVALID_TYPE') return res.status(400).json({ error: 'Only JPG, PNG, or WEBP images are allowed.' });
            if (err instanceof multer.MulterError || /multipart|boundary|unexpected end/i.test(err.message || '')) return res.status(400).json({ error: 'Invalid photo upload. Please try again.' });
            console.error('Upload error:', err.code || 'unknown');
            return res.status(500).json({ error: 'Upload failed.' });
          }
          const files = req.files || [];
          const manifest = editing ? parsePhotoEdit(req.body?.manifest, files.length) : null;
          if (!editing && !files.length) return res.status(400).json({ error: 'No photos were uploaded.' });
          if (!editing && req.existingPhotoCount + files.length > MAX_PHOTOS_PER_LISTING) return res.status(400).json({ error: `A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos (it already has ${req.existingPhotoCount}).` });
          const saved = await savePhotoBatch({
            files, directory: UPLOAD_DIR, prefix: PHOTO_URL_PREFIX,
            normalise: (buffer, mime) => normalisePhoto(buffer, mime, sharp),
            store: urls => editing ? editPhotoBatch(db, req.listing.id, req.userId, manifest, urls)
              : storePhotoBatch(db, req.listing.id, req.userId, urls, MAX_PHOTOS_PER_LISTING),
          });
          if (editing) {
            await cleanRemovedPhotos(db, UPLOAD_DIR, saved.removed);
            if (!res.destroyed) return res.json({ ok: true, photos: saved.photos });
          } else if (!res.destroyed) return res.status(201).json({ ok: true, photos: saved });
        } catch (error) {
          if (res.destroyed) return;
          if ([400, 403, 409].includes(error.status)) return res.status(error.status).json({ error: error.message });
          console.error('Saving photos failed:', error.code || 'unknown');
          return res.status(500).json({ error: 'Could not save photos.' });
        } finally { release(); }
      });
    } catch (err) {
      res.removeListener('close', onClose);
      release();
      return res.status(500).json({ error: 'Upload failed.' });
    }
  };
}
router.post('/:id/photos', requireUser, requireLogin, requireListingOwner, requireRoomForPhotos, receivePhotoBatch());
router.put('/:id/photos', requireUser, requireLogin, requireListingOwner, receivePhotoBatch(true));

/* ---------------------------------------------------------------------
 *  GET /api/listings/:id/photos   (read; public so anyone can browse)
 *  Success: 200 { photos: [{ id, url }] }   (empty array if none)
 * ------------------------------------------------------------------- */
router.get('/:id/photos', async (req, res) => {
  try {
    const listingId = validId(req.params.id);
    if (!listingId) {
      return res.status(400).json({ error: 'Invalid listing id.' });
    }
    const photos = await getPhotos(listingId);
    res.json({ photos });
  } catch (err) {
    console.error('Fetching photos failed:', safeErrorId(err));
    res.status(500).json({ error: 'Could not load photos.' });
  }
});


/* ---------------------------------------------------------------------
 *  GET /api/listings/photo-files/:name   (serve one image)
 *  Only names that look exactly like our generated ones are allowed, so
 *  nobody can request other files on the server (e.g. "../.env").
 * ------------------------------------------------------------------- */
router.get('/photo-files/:name', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!SAFE_FILENAME.test(req.params.name)) {
    return res.status(404).json({ error: 'Photo not found.' });
  }
  try {
    if (!(await photoIsReferenced(db, `${PHOTO_URL_PREFIX}/${req.params.name}`))) return res.status(404).json({ error: 'Photo not found.' });
  } catch (error) {
    console.error('Photo reference check failed:', error.code || 'unknown');
    return res.status(503).json({ error: 'Photo temporarily unavailable.' });
  }
  res.sendFile(
    path.join(UPLOAD_DIR, req.params.name),
    {
      cacheControl: false,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Type': ({ jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' })[path.extname(req.params.name).slice(1)],
        'Cache-Control': 'no-store', // removed uploads must not remain cacheable
      },
    },
    (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Photo not found.' });
    }
  );
});

module.exports = router;
