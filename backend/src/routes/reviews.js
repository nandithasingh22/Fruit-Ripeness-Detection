'use strict';
const express = require('express');
const { requireRole } = require('../auth');
const v = require('../validate');

module.exports = function reviewRoutes(db) {
  const router = express.Router();
  const list = db.prepare('SELECT id, name, fruit, batch_ref, rating, comment, created_at FROM reviews ORDER BY created_at DESC, id DESC LIMIT 200');
  const statsQ = db.prepare('SELECT COUNT(*) AS count, AVG(rating) AS avg FROM reviews');
  const insert = db.prepare('INSERT INTO reviews (user_id, name, fruit, batch_ref, rating, comment) VALUES (?,?,?,?,?,?)');
  const getOne = db.prepare('SELECT id, name, fruit, batch_ref, rating, comment, created_at FROM reviews WHERE id = ?');
  const findBatch = db.prepare('SELECT id FROM batches WHERE lower(id) = lower(?) OR lower(batch_number) = lower(?) ORDER BY created_at DESC LIMIT 1');

  const toApi = (r) => ({
    id: r.id, name: r.name, fruit: r.fruit, batch: r.batch_ref || '', rating: r.rating, comment: r.comment, createdAt: r.created_at,
  });

  router.get('/', (_req, res) => {
    const s = statsQ.get();
    res.json({
      reviews: list.all().map(toApi),
      count: s.count,
      average: s.count ? Math.round(s.avg * 10) / 10 : null,
    });
  });

  router.post('/', requireRole('customer'), (req, res, next) => {
    try {
      const b = req.body || {};
      const fruit = v.str(b.fruit, 'Fruit name', { max: 60, field: 'fruit' });
      const comment = v.str(b.comment, 'Your review', { max: 1000, field: 'comment' });
      const rating = v.num(b.rating, 'Rating', { min: 1, max: 5, field: 'rating' });
      if (!Number.isInteger(rating)) throw new v.ValidationError('Rating must be a whole number from 1 to 5.', 'rating');
      let batchRef = v.optStr(b.batch, 'Batch ID', { max: 40, field: 'batch' });
      if (batchRef) {
        const found = findBatch.get(batchRef, batchRef);
        if (!found) throw new v.ValidationError('No batch was found with that ID. Leave it blank or check the label.', 'batch');
        batchRef = found.id; // store the canonical Fruit ID
      }
      // The reviewer's name always comes from their account, never from the request.
      const id = insert.run(req.user.id, req.user.full_name, fruit, batchRef || null, rating, comment).lastInsertRowid;
      res.status(201).json({ review: toApi(getOne.get(id)) });
    } catch (e) { next(e); }
  });

  return router;
};
