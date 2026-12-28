'use strict';
const express = require('express');
const { toApi } = require('./batches');

// Quality passport for a batch. Public on purpose (it is what the QR label opens).
// It never includes prices, profit, account details or anything about who owns the record.
module.exports = function publicRoutes(db) {
  const router = express.Router();
  const byId = db.prepare('SELECT * FROM batches WHERE lower(id) = lower(?)');
  const byNumber = db.prepare('SELECT * FROM batches WHERE lower(batch_number) = lower(?) ORDER BY created_at DESC, id DESC LIMIT 2');
  const reviewStats = db.prepare('SELECT COUNT(*) AS count, AVG(rating) AS avg FROM reviews WHERE batch_ref = ?');
  const reviewList = db.prepare('SELECT name, rating, comment, created_at FROM reviews WHERE batch_ref = ? ORDER BY created_at DESC, id DESC LIMIT 5');

  router.get('/batches/:ref', (req, res) => {
    const ref = String(req.params.ref).trim().slice(0, 60);
    let row = byId.get(ref);
    if (!row) {
      const matches = byNumber.all(ref);
      // Batch numbers are typed by retailers and can repeat. Never guess which batch was meant.
      if (matches.length > 1) {
        return res.status(409).json({ error: 'More than one batch uses that batch number. Please enter the Fruit ID printed on the label (for example FR-1001) or scan the QR code.' });
      }
      row = matches[0];
    }
    if (!row) return res.status(404).json({ error: 'We could not find a batch with that ID. Please check the label and try again.' });
    const s = reviewStats.get(row.id);
    res.json({
      batch: toApi(row, { includePrices: false }),
      reviews: {
        count: s.count,
        average: s.count ? Math.round(s.avg * 10) / 10 : null,
        items: reviewList.all(row.id).map((r) => ({ name: r.name, rating: r.rating, comment: r.comment, createdAt: r.created_at })),
      },
    });
  });

  return router;
};
