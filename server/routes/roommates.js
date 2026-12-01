const { safeErrorId } = require('../http-security');
// UniMarket: roommate finder
//   GET   /api/roommates             -> active posts (filters: location, maxBudget)
//   POST  /api/roommates             -> post a roommate listing (must be logged in)
//   PATCH /api/roommates/:id/remove  -> take down your own post

const express = require('express');
const pool = require('../db');
const requireUser = require('../requireUser');
const { validId } = require('../safety-rules');
const { text, cents, filterCents, calendarDate, leaseLength, bodyObject } = require('../marketplace-input');

const router = express.Router();

const LOCATIONS = ['on_campus', 'off_campus', 'either'];

// Browse roommate posts
router.get('/', async (req, res) => {
  const conditions = ["r.status = 'active'", "u.suspended_at IS NULL"];
  const values = [];

  if (req.query.location !== undefined && !['', 'either', ...LOCATIONS].includes(req.query.location)) {
    return res.status(400).json({ error: 'Invalid location filter.' });
  }
  // On campus / off campus filter ("either" posts match both)
  if (req.query.location === 'on_campus' || req.query.location === 'off_campus') {
    values.push(req.query.location);
    conditions.push(`(r.location = $${values.length} OR r.location = 'either')`);
  }

  // Max budget in dollars
  let maxBudget;
  try { maxBudget = filterCents(req.query.maxBudget, 5000); }
  catch (error) { return res.status(400).json({ error: 'Invalid budget filter.' }); }
  if (maxBudget !== null) {
    values.push(maxBudget);
    conditions.push(`r.budget_cents <= $${values.length}`);
  }

  try {
    const result = await pool.query(
      `SELECT r.id, r.user_id, r.title, r.budget_cents, r.move_in, r.lease_months,
              r.location, r.has_place, r.about, r.created_at,
              u.display_name AS poster_name
         FROM roommate_posts r
         JOIN users u ON u.id = r.user_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY r.created_at DESC
        LIMIT 100`,
      values
    );
    res.json({ posts: result.rows });
  } catch (error) {
    console.error('Roommates list error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to load roommate posts.' });
  }
});

// Post a roommate listing
router.post('/', requireUser, async (req, res) => {
  if (!bodyObject(req.body)) return res.status(400).json({ error: 'Invalid roommate post data.' });
  const { location, hasPlace = false } = req.body;
  const budget = cents(req.body.budget, 5000);
  let title, about, leaseMonths, moveIn;
  try {
    title = text(req.body.title, 80, 'Title', true);
    about = text(req.body.about, 1000, 'About');
    leaseMonths = leaseLength(req.body.leaseMonths);
    moveIn = calendarDate(req.body.moveIn);
  } catch (error) { return res.status(400).json({ error: error.message }); }
  if (budget === null) return res.status(400).json({ error: 'Enter a monthly budget from $0 to $5,000 with up to two decimal places.' });
  if (!LOCATIONS.includes(location)) return res.status(400).json({ error: 'Pick on campus, off campus, or either.' });
  if (typeof hasPlace !== 'boolean') return res.status(400).json({ error: 'Invalid housing availability.' });

  try {
    const result = await pool.query(
      `INSERT INTO roommate_posts
         (user_id, title, budget_cents, move_in, lease_months, location, has_place, about)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [req.user.id, title, budget, moveIn, leaseMonths, location, hasPlace, about]
    );
    res.status(201).json({ ok: true, id: result.rows[0].id });
  } catch (error) {
    console.error('Roommate post error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to save your post.' });
  }
});

// Take down your own post
router.patch('/:id/remove', requireUser, async (req, res) => {
  const id = validId(req.params.id);
  if (!id) {
    return res.status(400).json({ error: 'Invalid post ID' });
  }
  try {
    const result = await pool.query(
      `UPDATE roommate_posts SET status = 'removed'
        WHERE id = $1 AND user_id = $2 AND status = 'active'
        RETURNING id`,
      [id, req.user.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Post not found.' });
    res.json({ ok: true });
  } catch (error) {
    console.error('Roommate remove error:', safeErrorId(error));
    res.status(500).json({ error: 'Unable to remove your post.' });
  }
});

module.exports = router;