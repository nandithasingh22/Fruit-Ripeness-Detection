'use strict';
// Node's built-in SQLite (Node >= 22.13): no native add-on to compile, so `npm install` just works everywhere.
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const config = require('./config');

function openDb(file = config.dbPath) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  // Minimal stand-in for better-sqlite3's transaction(): wraps fn so it runs atomically.
  db.transaction = (fn) => (...args) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      role          TEXT NOT NULL CHECK (role IN ('farmer','retailer','customer')),
      login_id      TEXT NOT NULL,
      full_name     TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_users_role_login ON users (role, lower(login_id));
    -- A farmer is matched to batches by name, so farmer names must be unique.
    CREATE UNIQUE INDEX IF NOT EXISTS ux_users_farmer_name ON users (lower(full_name)) WHERE role = 'farmer';

    CREATE TABLE IF NOT EXISTS batches (
      id             TEXT PRIMARY KEY,                 -- Fruit ID, e.g. FR-1001
      retailer_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      fruit          TEXT NOT NULL,
      variety        TEXT NOT NULL,
      supplier       TEXT NOT NULL,                    -- farmer name
      batch_number   TEXT NOT NULL,
      quantity       REAL NOT NULL CHECK (quantity > 0),
      shelf_life     TEXT NOT NULL,
      packaging_date TEXT NOT NULL,
      storage_temp   REAL NOT NULL,
      freshness      TEXT NOT NULL CHECK (freshness IN ('Very fresh','Fresh','Moderate')),
      sweetness      REAL NOT NULL,                    -- average Brix, computed from readings
      grade          TEXT NOT NULL CHECK (grade IN ('A','B','C')),
      readings       TEXT NOT NULL,                    -- JSON array of Brix readings
      farmer_price   REAL NOT NULL CHECK (farmer_price >= 0),
      retail_price   REAL NOT NULL CHECK (retail_price >= 0),
      retailer_name  TEXT NOT NULL,
      created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS ix_batches_retailer ON batches (retailer_id);
    CREATE INDEX IF NOT EXISTS ix_batches_supplier ON batches (lower(supplier));
    CREATE INDEX IF NOT EXISTS ix_batches_number   ON batches (lower(batch_number));

    CREATE TABLE IF NOT EXISTS reviews (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      fruit      TEXT NOT NULL,
      batch_ref  TEXT,
      rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment    TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS ix_reviews_created ON reviews (created_at DESC);

    -- Results from the external mango/banana ripeness + sweetness model (image-based ESTIMATES).
    -- Only real model answers are stored. The photo itself is not stored; image_sha256 is a reference/dedupe key.
    CREATE TABLE IF NOT EXISTS ripeness_predictions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      fruit           TEXT NOT NULL CHECK (fruit IN ('mango','banana')),
      status          TEXT NOT NULL CHECK (status IN ('ok','possibly_spoiled','not_sure')),
      stage           TEXT,
      brix            REAL,
      sweetness_label TEXT,
      confidence      REAL,
      message         TEXT NOT NULL,
      batch_id        TEXT REFERENCES batches(id) ON DELETE SET NULL,
      image_sha256    TEXT NOT NULL,
      created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX IF NOT EXISTS ix_ripeness_user ON ripeness_predictions (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS ix_ripeness_batch ON ripeness_predictions (batch_id);
  `);
  // Demo data used to contain an Apple batch; the project now supports Banana and Mango only.
  // Narrow, idempotent update: touches only the untouched built-in demo row.
  db.prepare(`UPDATE batches SET fruit='Banana', variety='Robusta', shelf_life='7 days', storage_temp=13,
              farmer_price=40, retail_price=60
              WHERE id='FR-1001' AND fruit='Apple' AND variety='Royal Gala' AND supplier='Green Valley Farms' AND batch_number='BT-2026-01'`).run();
  return db;
}

const DEMO_PASSWORD = 'Verdant@123';

function seedDemo(db) {
  const hasUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;
  if (hasUsers) return false;
  const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const addUser = db.prepare('INSERT INTO users (role, login_id, full_name, password_hash) VALUES (?,?,?,?)');
  const tx = db.transaction(() => {
    addUser.run('farmer', 'greenvalley', 'Green Valley Farms', hash);
    addUser.run('farmer', 'sunrise', 'Sunrise Mango Farms', hash);
    const r1 = addUser.run('retailer', 'harvest', 'Harvest Market', hash).lastInsertRowid;
    const r2 = addUser.run('retailer', 'dailybasket', 'Daily Basket', hash).lastInsertRowid;
    addUser.run('customer', 'demo', 'Demo Customer', hash);

    const addBatch = db.prepare(`INSERT INTO batches
      (id, retailer_id, fruit, variety, supplier, batch_number, quantity, shelf_life, packaging_date, storage_temp,
       freshness, sweetness, grade, readings, farmer_price, retail_price, retailer_name)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    addBatch.run('FR-1001', r1, 'Banana', 'Robusta', 'Green Valley Farms', 'BT-2026-01', 420, '7 days', '2026-12-04', 13,
      'Very fresh', 13.0, 'A', JSON.stringify([12.5, 13, 13.5, 12.8, 13.2]), 40, 60, 'Harvest Market');
    addBatch.run('FR-1002', r2, 'Mango', 'Alphonso', 'Sunrise Mango Farms', 'BT-2026-02', 280, '10 days', '2026-12-06', 10,
      'Very fresh', 16.5, 'A', JSON.stringify([16.1, 16.7, 16.4, 16.8]), 70, 105, 'Daily Basket');
  });
  tx();
  return true;
}

module.exports = { openDb, seedDemo, DEMO_PASSWORD };
