'use strict';
const express = require('express');
const { requireRole } = require('../auth');
const v = require('../validate');

const FRESHNESS = ['Very fresh', 'Fresh', 'Moderate'];
const GRADES = ['A', 'B', 'C'];

// DB row -> the JSON shape the frontend uses.
function toApi(r, { includePrices = true } = {}) {
  const out = {
    id: r.id,
    fruit: r.fruit,
    variety: r.variety,
    supplier: r.supplier,
    batch: r.batch_number,
    quantity: r.quantity,
    shelfLife: r.shelf_life,
    packagingDate: r.packaging_date,
    storageTemp: r.storage_temp,
    freshness: r.freshness,
    sweetness: r.sweetness,
    grade: r.grade,
    readings: JSON.parse(r.readings),
    retailer: r.retailer_name,
    updatedAt: r.updated_at,
  };
  if (includePrices) {
    out.farmerPrice = r.farmer_price;
    out.retailPrice = r.retail_price;
  }
  return out;
}

function parseBatch(b) {
  b = b || {};
  if (!Array.isArray(b.readings) || b.readings.length < 1) {
    throw new v.ValidationError('Enter at least one valid Brix sample.', 'readings');
  }
  if (b.readings.length > 50) throw new v.ValidationError('At most 50 Brix samples are allowed.', 'readings');
  const readings = b.readings.map((x) => v.num(x, 'Brix reading', { min: 0, max: 100, exclusiveMin: true, field: 'readings' }));
  const avg = readings.reduce((a, c) => a + c, 0) / readings.length;
  return {
    fruit: v.str(b.fruit, 'Fruit name', { max: 60, field: 'fruit' }),
    variety: v.str(b.variety, 'Fruit variety', { max: 60, field: 'variety' }),
    supplier: v.str(b.supplier, 'Supplier / farmer name', { max: 80, field: 'supplier' }),
    batch_number: v.str(b.batch, 'Batch number', { max: 40, field: 'batch' }),
    quantity: v.num(b.quantity, 'Quantity', { min: 0, max: 10_000_000, exclusiveMin: true, field: 'quantity' }),
    shelf_life: v.str(b.shelfLife, 'Shelf life', { max: 40, field: 'shelfLife' }),
    packaging_date: v.isoDate(b.packagingDate, 'Packaging date', 'packagingDate'),
    storage_temp: v.num(b.storageTemp, 'Storage temperature', { min: -40, max: 60, field: 'storageTemp' }),
    freshness: v.oneOf(b.freshness, 'Freshness', FRESHNESS, 'freshness'),
    sweetness: v.round(avg, 1),
    grade: v.oneOf(b.grade, 'Quality grade', GRADES, 'grade'),
    readings: JSON.stringify(readings),
    farmer_price: v.num(b.farmerPrice, 'Farmer purchase price', { min: 0, max: 1_000_000, field: 'farmerPrice' }),
    retail_price: v.num(b.retailPrice, 'Retail selling price', { min: 0, max: 1_000_000, field: 'retailPrice' }),
    retailer_name: v.str(b.retailer, 'Retailer name', { max: 80, field: 'retailer' }),
  };
}

module.exports = function batchRoutes(db) {
  const router = express.Router();

  const listForRetailer = db.prepare('SELECT * FROM batches WHERE retailer_id = ? ORDER BY created_at DESC, id DESC');
  // A farmer sees the batches whose supplier name matches their registered name.
  const listForFarmer = db.prepare('SELECT * FROM batches WHERE lower(supplier) = lower(?) ORDER BY created_at DESC, id DESC');
  const getOne = db.prepare('SELECT * FROM batches WHERE id = ?');
  const nextIdQ = db.prepare("SELECT COALESCE(MAX(CAST(SUBSTR(id, 4) AS INTEGER)), 1000) + 1 AS n FROM batches");

  const COLS = ['fruit', 'variety', 'supplier', 'batch_number', 'quantity', 'shelf_life', 'packaging_date', 'storage_temp',
    'freshness', 'sweetness', 'grade', 'readings', 'farmer_price', 'retail_price', 'retailer_name'];
  const insert = db.prepare(`INSERT INTO batches (id, retailer_id, ${COLS.join(', ')}) VALUES (@id, @retailer_id, ${COLS.map((c) => '@' + c).join(', ')})`);
  const update = db.prepare(`UPDATE batches SET ${COLS.map((c) => `${c} = @${c}`).join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = @id AND retailer_id = @retailer_id`);
  const remove = db.prepare('DELETE FROM batches WHERE id = ? AND retailer_id = ?');

  const create = db.transaction((retailerId, data) => {
    const id = 'FR-' + nextIdQ.get().n;
    insert.run({ id, retailer_id: retailerId, ...data });
    return id;
  });

  router.get('/', requireRole('retailer', 'farmer'), (req, res) => {
    const rows = req.user.role === 'retailer'
      ? listForRetailer.all(req.user.id)
      : listForFarmer.all(req.user.full_name);
    res.json({ batches: rows.map((r) => toApi(r)) });
  });

  router.post('/', requireRole('retailer'), (req, res, next) => {
    try {
      const id = create(req.user.id, parseBatch(req.body));
      res.status(201).json({ batch: toApi(getOne.get(id)) });
    } catch (e) { next(e); }
  });

  router.put('/:id', requireRole('retailer'), (req, res, next) => {
    try {
      const existing = getOne.get(req.params.id);
      if (!existing || existing.retailer_id !== req.user.id) return res.status(404).json({ error: 'Batch not found.' });
      update.run({ ...parseBatch(req.body), id: existing.id, retailer_id: req.user.id });
      res.json({ batch: toApi(getOne.get(existing.id)) });
    } catch (e) { next(e); }
  });

  router.delete('/:id', requireRole('retailer'), (req, res) => {
    const info = remove.run(req.params.id, req.user.id);
    if (!info.changes) return res.status(404).json({ error: 'Batch not found.' });
    res.json({ ok: true });
  });

  return router;
};
module.exports.toApi = toApi;
