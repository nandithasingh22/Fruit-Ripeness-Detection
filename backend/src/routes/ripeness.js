'use strict';
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const { rateLimit } = require('express-rate-limit');
const { requireRole } = require('../auth');
const config = require('../config');
const v = require('../validate');

const FRUITS = ['mango', 'banana'];
const STATUSES = ['ok', 'possibly_spoiled', 'not_sure', 'error'];
const SERVICE_DOWN = 'The service is unavailable right now. Please try again later.';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 },
});

class UpstreamError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// Proxy to the friend's Colab model API. The browser never talks to Colab directly.
//   GET  {base}/health   -> {"status":"up"}
//   POST {base}/predict  -> multipart: image (jpg/png) + fruit ("mango"|"banana")
module.exports = function ripenessRoutes(db, opts = {}) {
  const getUrl = opts.getUrl || config.getRipenessApiUrl;
  const timeoutMs = opts.timeoutMs || config.ripenessTimeoutMs;
  const router = express.Router();

  const insert = db.prepare(`INSERT INTO ripeness_predictions
    (user_id, fruit, status, stage, brix, sweetness_label, confidence, message, batch_id, image_sha256)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const findSame = db.prepare(`SELECT id FROM ripeness_predictions
    WHERE user_id = ? AND fruit = ? AND image_sha256 = ? AND status = ? AND IFNULL(stage,'') = IFNULL(?,'')
      AND IFNULL(batch_id,'') = IFNULL(?,'')`);
  const findBatch = db.prepare('SELECT id FROM batches WHERE lower(id) = lower(?) OR lower(batch_number) = lower(?) ORDER BY created_at DESC LIMIT 1');
  const history = db.prepare(`SELECT id, fruit, status, stage, brix, sweetness_label, message, batch_id, created_at
    FROM ripeness_predictions WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`);

  const limiter = rateLimit({
    windowMs: 60_000, limit: opts.rateLimit || 20, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many predictions in a short time. Please wait a minute and try again.' },
  });

  async function callUpstream(path, init) {
    const base = getUrl();
    if (!base) throw new UpstreamError(503, 'not_configured', 'The prediction service is not set up yet. Please contact the administrator.');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(base + path, { ...init, signal: ctrl.signal, redirect: 'error' });
    } catch (e) {
      if (e.name === 'AbortError') throw new UpstreamError(504, 'timeout', 'The prediction took too long. The service may be starting up; please try again.');
      throw new UpstreamError(503, 'unavailable', SERVICE_DOWN);
    } finally {
      clearTimeout(timer);
    }
  }

  // Is the model API reachable? (called once by the UI when the customer page opens)
  router.get('/health', requireRole('customer'), async (_req, res) => {
    if (!getUrl()) return res.json({ available: false, configured: false });
    try {
      const r = await callUpstream('/health', { method: 'GET' });
      const j = await r.json().catch(() => null);
      res.json({ available: r.ok && j && j.status === 'up', configured: true });
    } catch { res.json({ available: false, configured: true }); }
  });

  router.get('/', requireRole('customer'), (req, res) => {
    res.json({ predictions: history.all(req.user.id) });
  });

  router.post('/', requireRole('customer'), limiter, upload.single('image'), async (req, res, next) => {
    try {
      // ---- validate (never trust the browser) ----
      const fruit = typeof req.body?.fruit === 'string' ? req.body.fruit.trim().toLowerCase() : '';
      if (!fruit) throw new v.ValidationError('Please select a fruit (Mango or Banana).', 'fruit');
      if (!FRUITS.includes(fruit)) throw new v.ValidationError('Only Mango and Banana are supported.', 'fruit');
      if (!req.file || !req.file.size) throw new v.ValidationError('Please choose a fruit image first.', 'image');
      let meta;
      try { meta = await sharp(req.file.buffer).metadata(); } catch { meta = null; }
      if (!meta || !['jpeg', 'png'].includes(meta.format)) {
        throw new v.ValidationError('Please upload a valid JPG or PNG image.', 'image');
      }
      if ((meta.width || 0) * (meta.height || 0) > 40_000_000) throw new v.ValidationError('That image is too large to process.', 'image');

      let batchId = null;
      const batchRef = typeof req.body?.batch === 'string' ? req.body.batch.trim() : '';
      if (batchRef) {
        const found = findBatch.get(batchRef.slice(0, 40), batchRef.slice(0, 40));
        if (!found) throw new v.ValidationError('No batch was found with that ID. Leave it blank or check the label.', 'batch');
        batchId = found.id;
      }

      // ---- call the model ----
      const form = new FormData();
      form.append('image', new Blob([req.file.buffer], { type: meta.format === 'png' ? 'image/png' : 'image/jpeg' }), 'photo.jpg');
      form.append('fruit', fruit);
      const r = await callUpstream('/predict', { method: 'POST', body: form });

      let data = null;
      try { data = await r.json(); } catch { /* handled below */ }
      // The API can answer HTTP 200 with status "error", and may use e.g. 422 with the same JSON shape,
      // so the JSON `status` field decides, not the HTTP code.
      const valid = data && typeof data === 'object' && STATUSES.includes(data.status) && typeof data.message === 'string';
      if (!valid) {
        console.error(`[ripeness] unusable response from model API (HTTP ${r.status})`);
        throw new UpstreamError(502, 'bad_response', 'The prediction service sent an unexpected response. Please try again later.');
      }
      if (data.status === 'ok') {
        const brix = Number(data.brix);
        if (typeof data.stage !== 'string' || !data.stage || !Number.isFinite(brix) || typeof data.sweetness_label !== 'string') {
          console.error('[ripeness] "ok" response missing stage/brix/sweetness_label');
          throw new UpstreamError(502, 'bad_response', 'The prediction service sent an unexpected response. Please try again later.');
        }
      }

      const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
      const prediction = {
        status: data.status,
        fruit: typeof data.fruit === 'string' ? data.fruit : fruit,
        stage: typeof data.stage === 'string' ? data.stage : null,
        // Brix is only meaningful for status "ok"; never shown for spoiled / unsure / error results.
        brix: data.status === 'ok' ? num(data.brix) : null,
        sweetness_label: data.status === 'ok' && typeof data.sweetness_label === 'string' ? data.sweetness_label : null,
        confidence: num(data.confidence),
        message: data.message, // shown to the user exactly as returned
      };

      // ---- save real predictions (not "error" answers), skipping exact repeats ----
      let savedId = null;
      if (prediction.status !== 'error') {
        const sha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
        const same = findSame.get(req.user.id, fruit, sha, prediction.status, prediction.stage, batchId);
        if (same) savedId = same.id;
        else {
          try {
            savedId = Number(insert.run(req.user.id, fruit, prediction.status, prediction.stage, prediction.brix,
              prediction.sweetness_label, prediction.confidence, prediction.message, batchId, sha).lastInsertRowid);
          } catch (e) { console.error('[ripeness] could not save prediction:', e.message); }
        }
      }
      res.json({ prediction, saved: savedId !== null, id: savedId });
    } catch (e) {
      if (e instanceof UpstreamError) return res.status(e.status).json({ error: e.message, code: e.code });
      next(e);
    }
  });

  return router;
};
