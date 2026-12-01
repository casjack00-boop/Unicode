const { safeErrorId } = require('../http-security');

const express = require('express');
const pool = require('../db');
const requireUser = require('../requireUser');
const { normalizeISBN } = require('../isbn');
const { parseDimensions } = require('../listing-dimensions');
const { validId } = require('../safety-rules');
const { text, cents, filterCents, bodyObject } = require('../marketplace-input');

const router = express.Router();

const validCategories = [
  'all', 'textbooks', 'furniture', 'dorm',
  'electronics', 'clothing', 'other'
];

const sortOptions = {
  recommended: 'l.created_at DESC, l.id DESC',
  newest: 'l.created_at DESC, l.id DESC',
  price_asc: 'l.price_cents ASC, l.id DESC',
  price_desc: 'l.price_cents DESC, l.id DESC'
};

// Options for the textbook filter dropdowns
router.get('/filters', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        ARRAY(
          SELECT DISTINCT department
          FROM listings
          WHERE category = 'textbooks'
            AND status = 'active'
            AND department IS NOT NULL
          ORDER BY department
        ) AS departments,
        ARRAY(
          SELECT DISTINCT course_number
          FROM listings
          WHERE category = 'textbooks'
            AND status = 'active'
            AND course_number IS NOT NULL
          ORDER BY course_number
        ) AS courses,
        ARRAY(
          SELECT DISTINCT edition
          FROM listings
          WHERE category = 'textbooks'
            AND status = 'active'
            AND edition IS NOT NULL
          ORDER BY edition
        ) AS editions
    `);

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Filter error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to load filters' });
  }
});

// Search all active marketplace listings
router.get('/', async (req, res) => {
  try {
    for (const key of ['search', 'category', 'sort', 'condition', 'housing', 'department', 'course', 'edition']) {
      const value = req.query[key];
      if (value !== undefined && (typeof value !== 'string' || value.includes('\0') || value.length > 200)) {
        return res.status(400).json({ error: 'Invalid search filter.' });
      }
    }
    const search = (req.query.search || '').trim();
    const category = String(req.query.category || 'all');
    const sort = String(req.query.sort || 'recommended');

    if (!validCategories.includes(category) || !Object.hasOwn(sortOptions, sort)) {
      return res.status(400).json({ error: 'Invalid filter or sort' });
    }

    let minPrice, maxPrice;
    try {
      minPrice = filterCents(req.query.minPrice, 10000);
      maxPrice = filterCents(req.query.maxPrice, 10000);
    } catch (error) { return res.status(400).json({ error: error.message }); }

    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
      return res.status(400).json({ error: 'Minimum exceeds maximum' });
    }

    const conditions = ["l.status = 'active'", "NOT EXISTS (SELECT 1 FROM users u WHERE u.id=l.seller_id AND u.suspended_at IS NOT NULL)"];
    const values = [];

    function addCondition(sql, value) {
      values.push(value);
      conditions.push(sql.replace('?', `$${values.length}`));
    }

    const searchISBN = search ? normalizeISBN(search) : null;
    let relevance = '';
    if (searchISBN) {
      addCondition('l.isbn = ?', searchISBN);
    } else if (search) {
      values.push(search.toLowerCase());
      const term = `$${values.length}`;
      const exact = `strpos(lower(concat_ws(' ', l.title, l.description, l.category,
        l.author, l.department, l.course_number, l.edition)), ${term}) > 0`;
      const fuzzy = `greatest(word_similarity(${term}, lower(l.title)),
        word_similarity(${term}, lower(coalesce(l.author, ''))))`;
      const allowFuzzy = search.length >= 4 && /[a-z]/i.test(search);
      conditions.push(allowFuzzy ? `(${exact} OR ${fuzzy} >= 0.45)` : `(${exact})`);
      if (sort === 'recommended') relevance = `CASE WHEN ${exact} THEN 0 ELSE 1 END, ${allowFuzzy ? fuzzy + ' DESC, ' : ''}`;
    }

    const condition = String(req.query.condition || '');
    if (condition) {
      if (!['new', 'like_new', 'good', 'fair'].includes(condition)) {
        return res.status(400).json({ error: 'Invalid condition' });
      }
      addCondition('l.condition = ?', condition);
    }

    const housing = String(req.query.housing || '');
    if (housing) {
      if (!['on_campus', 'off_campus'].includes(housing)) {
        return res.status(400).json({ error: 'Invalid housing filter' });
      }
      addCondition('EXISTS (SELECT 1 FROM users u WHERE u.id = l.seller_id AND u.housing = ?)', housing);
    }

    if (category !== 'all') {
      addCondition('l.category = ?', category);
    }

    if (minPrice !== null) {
      addCondition('l.price_cents >= ?', minPrice);
    }

    if (maxPrice !== null) {
      addCondition('l.price_cents <= ?', maxPrice);
    }

    if (category === 'textbooks') {
      for (const [field, column] of [
        ['department', 'department'],
        ['course', 'course_number'],
        ['edition', 'edition']
      ]) {
        const value = String(req.query[field] || '').trim();
        if (value) addCondition(`l.${column} = ?`, value);
      }
    }

    const sql = `
      SELECT
        l.id, l.title, l.description, l.price_cents,
        l.category, l.condition, l.department,
        l.course_number, l.edition, l.isbn, l.created_at,
        (SELECT u.housing FROM users u WHERE u.id = l.seller_id) AS seller_housing,
        (
          SELECT lp.url
          FROM listing_photos lp
          WHERE lp.listing_id = l.id
          ORDER BY lp.position
          LIMIT 1
        ) AS photo_url,
        ARRAY(SELECT lp.url FROM listing_photos lp
              WHERE lp.listing_id = l.id ORDER BY lp.position LIMIT 3) AS photo_urls
      FROM listings l
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${relevance}${sortOptions[sort]}
      LIMIT 100
    `;

    const result = await pool.query(sql, values);
    res.json(result.rows);
  } catch (error) {
    console.error('Browse error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to load listings' });
  }
});



// My Listings: the logged-in student's own items (for my-listings.html)
// Must come BEFORE '/:id' or "mine" would be read as a listing id.
router.get('/mine', requireUser, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT l.id, l.title, l.price_cents, l.category, l.condition, l.status, l.created_at,
              EXISTS (SELECT 1 FROM marketplace_deals d WHERE d.listing_id=l.id AND d.status='completed') AS transaction_completed,
              (SELECT lp.url FROM listing_photos lp
                WHERE lp.listing_id = l.id ORDER BY lp.position LIMIT 1) AS photo_url
         FROM listings l
        WHERE l.seller_id = $1 AND l.status <> 'removed'
        ORDER BY l.created_at DESC, l.id DESC`,
      [req.user.id]
    );
    res.json({ listings: result.rows });
  } catch (error) {
    console.error('My listings error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to load your listings.' });
  }
});

// Retrieve only an owned listing's editable metadata, including sold listings.
// Photos are deliberately excluded: a duplicate must have current photos.
router.get('/:id/copy', requireUser, async (req, res) => {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid listing ID.' });
  try {
    const result = await pool.query(`SELECT title, description, price_cents, category, condition,
      meeting_spot, department, course_number, edition, author, isbn,
      width_measure, height_measure, depth_measure, dimension_unit
      FROM listings WHERE id = $1 AND seller_id = $2 AND status <> 'removed'`, [id, req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Listing not found.' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ listing: result.rows[0] });
  } catch (error) {
    console.error('Copy listing error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to copy listing.' });
  }
});

// The shared editor exposes only active listings owned by the authenticated seller.
router.get('/:id/edit', requireUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid listing ID.' });
  try {
    const result = await pool.query(`SELECT l.id, l.title, l.description, l.price_cents, l.category, l.condition,
      l.meeting_spot, l.department, l.course_number, l.edition, l.author, l.isbn,
      l.width_measure, l.height_measure, l.depth_measure, l.dimension_unit,
      ARRAY(SELECT lp.url FROM listing_photos lp WHERE lp.listing_id=l.id ORDER BY lp.position LIMIT 3) AS photo_urls,
      COALESCE((SELECT json_agg(json_build_object('id',lp.id,'url',lp.url) ORDER BY lp.position) FROM listing_photos lp WHERE lp.listing_id=l.id), '[]'::json) AS photos
      FROM listings l WHERE l.id = $1 AND l.seller_id = $2 AND l.status = 'active'`, [id, req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Active listing not found. Manage reserved or sold items in My listings.' });
    res.json({ listing: result.rows[0] });
  } catch (error) {
    console.error('Load listing editor:', error.code || error.name);
    res.status(500).json({ error: 'Unable to load listing for editing.' });
  }
});

// Active listings only; price alerts can later be triggered by this endpoint.
router.patch('/:id/price', requireUser, async (req, res) => {
  const id = validId(req.params.id);
  const price = req.body?.price;
  if (!id) return res.status(400).json({ error: 'Invalid listing ID.' });
  if (cents(price, 10000) === null) {
    return res.status(400).json({ error: 'Enter a price from $0 to $10,000 with up to two decimal places.' });
  }
  try {
    const result = await pool.query(`UPDATE listings SET price_cents = $1
      WHERE id = $2 AND seller_id = $3 AND status = 'active' RETURNING id, price_cents`,
      [Math.round(price * 100), id, req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Active listing not found.' });
    res.json({ ok: true, listing: result.rows[0] });
  } catch (error) {
    console.error('Update price error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to update price.' });
  }
});

// Mark your own listing as sold (or bring it back) or remove it
const STATUS_CHANGES = ['active', 'sold', 'removed'];

router.patch('/:id/status', requireUser, async (req, res) => {
  const id = validId(req.params.id);
  const { status } = req.body || {};

  if (!id) {
    return res.status(400).json({ error: 'Invalid listing ID' });
  }
  if (!STATUS_CHANGES.includes(status)) {
    return res.status(400).json({ error: 'Status must be active, sold, or removed.' });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await client.query(`UPDATE listings SET status=$1
      WHERE id=$2 AND seller_id=$3 AND status NOT IN ('removed','reserved')
        AND ($1 <> 'active' OR NOT EXISTS (SELECT 1 FROM marketplace_deals d WHERE d.listing_id=$2 AND d.status='completed'))
      RETURNING id,status`, [status,id,req.user.id]);
    if (!result.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Listing is unavailable, reserved, or already exchanged. Manage reservations in Transactions.' });
    }
    if (status !== 'active') await client.query(`UPDATE marketplace_deals
      SET status='cancelled',revision=revision+1,updated_at=NOW()
      WHERE listing_id=$1 AND status='pending'`, [id]);
    await client.query('COMMIT');
    res.json({ ok: true, listing: result.rows[0] });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Update status error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to update listing.' });
  } finally { client?.release(); }
});


// Get one listing for the Item Details page
router.get('/:id', async (req, res) => {
  const id = validId(req.params.id);

  if (!id) {
    return res.status(400).json({
      error: 'Invalid listing ID'
    });
  }

  try {
    const result = await pool.query(
      `SELECT
         l.*,
         u.display_name AS seller_name,
         u.housing AS seller_housing,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'url', lp.url,
                 'position', lp.position
               )
               ORDER BY lp.position
             )
             FROM listing_photos lp
             WHERE lp.listing_id = l.id
           ),
           '[]'::json
         ) AS photos
       FROM listings l
       JOIN users u ON u.id = l.seller_id
       WHERE l.id = $1
         AND l.status IN ('active','reserved') AND u.suspended_at IS NULL`,
      [id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        error: 'Listing not found'
      });
    }

    // Match the response format expected by public/item.js
    res.json({
      listing: result.rows[0]
    });

  } catch (error) {
    console.error('Item details error:', safeErrorId(error));

    res.status(500).json({
      error: 'Unable to load listing'
    });
  }
});


// Post a new listing (must be logged in)
const CATEGORIES = ['textbooks', 'furniture', 'dorm', 'electronics', 'clothing', 'other'];
const CONDITIONS = ['new', 'like_new', 'good', 'fair'];

// Creation and editing deliberately share all metadata validation.
async function saveListing(req, res, editing = false) {
  const id = editing ? validId(req.params.id) : null;
  if (editing) {
    res.setHeader('Cache-Control', 'no-store');
    if (!id) return res.status(400).json({ error: 'Invalid listing ID.' });
  }
  if (!bodyObject(req.body)) return res.status(400).json({ error: 'Invalid listing data.' });
  const { category, condition } = req.body;
  const price = cents(req.body.price, 10000);
  if (price === null) return res.status(400).json({ error: 'Enter a price from $0 to $10,000 with up to two decimal places.' });
  let title, description, meetingSpot, department, courseNumber, edition, author;
  try {
    title = text(req.body.title, 80, 'Title', true);
    description = text(req.body.description, 1000, 'Description');
    meetingSpot = text(req.body.meetingSpot, 120, 'Meeting spot');
    if (category === 'textbooks') {
      department = text(req.body.department, 20, 'Department');
      courseNumber = text(req.body.courseNumber, 20, 'Course number');
      edition = text(req.body.edition, 30, 'Edition');
      author = text(req.body.author, 80, 'Author');
    }
  } catch (error) { return res.status(400).json({ error: error.message }); }
  if (!CATEGORIES.includes(category)) {
    return res.status(400).json({ error: 'Please pick a category.' });
  }
  if (!CONDITIONS.includes(condition)) {
    return res.status(400).json({ error: 'Please pick a condition.' });
  }

  let dimensions;
  try { dimensions = parseDimensions(category, req.body.dimensions); }
  catch (error) { return res.status(400).json({ error: error.message }); }

  // Textbook details only matter for textbooks
  const isBook = category === 'textbooks';
  const rawISBN = req.body.isbn;
  let isbn = null;
  if (isBook && rawISBN !== undefined && rawISBN !== null) {
    if (typeof rawISBN !== 'string' || rawISBN.length > 40) {
      return res.status(400).json({ error: 'Enter a valid ISBN-10 or ISBN-13.' });
    }
    if (rawISBN.trim()) {
      isbn = normalizeISBN(rawISBN);
      if (!isbn) return res.status(400).json({ error: 'Enter a valid ISBN-10 or ISBN-13, or leave ISBN blank.' });
    }
  }

  try {
    if (editing) {
      // The UPDATE itself checks ownership and active status under PostgreSQL's row lock.
      // Never change seller, status, photos, creation date or existing deal terms.
      const result = await pool.query(`UPDATE listings SET
        title=$1, description=$2, price_cents=$3, category=$4, condition=$5, meeting_spot=$6,
        department=$7, course_number=$8, edition=$9, author=$10, isbn=$11,
        width_measure=$12, height_measure=$13, depth_measure=$14, dimension_unit=$15
        WHERE id=$16 AND seller_id=$17 AND status='active' RETURNING id`, [
        title, description, price, category, condition, meetingSpot,
        department ?? null, courseNumber ?? null, edition ?? null, author ?? null,
        isbn, ...dimensions, id, req.user.id
      ]);
      if (!result.rows.length) return res.status(404).json({ error: 'Active listing not found. It may no longer be available for editing.' });
      return res.json({ ok: true, id: result.rows[0].id });
    }
    const result = await pool.query(`
      INSERT INTO listings
        (seller_id, title, description, price_cents, category, condition, meeting_spot,
         department, course_number, edition, author, isbn,
         width_measure, height_measure, depth_measure, dimension_unit)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      RETURNING id
    `, [
      req.user.id, title, description, price, category, condition, meetingSpot,
      department ?? null, courseNumber ?? null, edition ?? null, author ?? null,
      isbn, ...dimensions
    ]);
    res.status(201).json({ ok: true, id: result.rows[0].id });
  } catch (error) {
    if(error.code==='UMS01') return res.status(429).json({error:'You can post up to 10 listings per hour.'});
    if(error.code==='UMS02') return res.status(409).json({error:'A matching listing was posted recently. Check My Listings before retrying.'});
    if(error.code==='UMS03') return res.status(403).json({error:'Account suspended.'});
    console.error(editing ? 'Edit listing error:' : 'Post listing error:', error.code || error.name);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
}
router.post('/', requireUser, (req, res) => saveListing(req, res));
router.patch('/:id/edit', requireUser, (req, res) => saveListing(req, res, true));

module.exports = router;
