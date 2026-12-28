'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');
const config = require('./config');
const { loadUser } = require('./auth');

function createApp(db, options = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);

  if (options.requestLog ?? config.requestLog) {
    app.use((req, res, next) => {
      const t0 = process.hrtime.bigint(), where = req.originalUrl.split('?')[0];
      res.on('finish', () => {
        if (where === '/api/health') return;
        console.log(`${new Date().toISOString()} ${req.method} ${where} ${res.statusCode} ${Number((process.hrtime.bigint() - t0) / 1000000n)}ms`);
      });
      next();
    });
  }

  app.use(helmet({
    hsts: false, // leave HSTS to the HTTPS reverse proxy in production
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'script-src-attr': ["'unsafe-inline'"], // the UI uses inline onclick handlers
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:', 'https://images.unsplash.com'],
        'connect-src': ["'self'"],
        'worker-src': ["'self'", 'blob:'],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': null, // would break http://localhost and LAN testing
      },
    },
  }));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } }));
  api.use(loadUser(db));

  const authLimiter = rateLimit({
    windowMs: 15 * 60_000, limit: config.authRateLimit, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again in a few minutes.' },
  });
  api.use('/auth/login', authLimiter);
  api.use('/auth/register', authLimiter);

  api.get('/health', (_req, res) => res.json({ ok: true }));
  // Non-secret settings the page needs. (The model API address is never sent to the browser.)
  api.get('/config', (_req, res) => res.json({ publicBaseUrl: options.publicBaseUrl ? options.publicBaseUrl() : config.getPublicBaseUrl() }));
  api.use('/auth', require('./routes/auth')(db));
  api.use('/batches', require('./routes/batches')(db));
  api.use('/public', require('./routes/public')(db));
  api.use('/reviews', require('./routes/reviews')(db));
  api.use('/farmers', require('./routes/farmers')(db));
  api.use('/ripeness', require('./routes/ripeness')(db, options.ripeness));
  api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);

  // The frontend (static files) is served by the same server, so the app and API share one origin.
  app.use(express.static(config.frontendDir, { extensions: ['html'] }));

  // Central error handler
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That image is too large (max 8 MB).' : 'Upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON in request.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : err.message, ...(err.field ? { field: err.field } : {}) });
  });

  return app;
}

module.exports = { createApp };
