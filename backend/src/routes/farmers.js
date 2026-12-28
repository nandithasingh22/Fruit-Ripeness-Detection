'use strict';
const express = require('express');
const { requireRole } = require('../auth');

// Lets a retailer pick a registered farmer when creating a batch.
module.exports = function farmerRoutes(db) {
  const router = express.Router();
  const list = db.prepare("SELECT full_name FROM users WHERE role = 'farmer' ORDER BY lower(full_name)");
  router.get('/', requireRole('retailer'), (_req, res) => {
    res.json({ farmers: list.all().map((r) => r.full_name) });
  });
  return router;
};
