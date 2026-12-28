'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const envFile = path.resolve(process.env.ENV_FILE || path.join(__dirname, '..', '.env'));
require('dotenv').config({ path: envFile, quiet: true });

const isProd = process.env.NODE_ENV === 'production';
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
fs.mkdirSync(dataDir, { recursive: true });

// JWT secret: use the env var if provided, otherwise generate one once and persist it
// so that sessions survive server restarts without anyone having to configure anything.
function loadSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) return process.env.JWT_SECRET;
  if (isProd) {
    console.warn('[config] JWT_SECRET is not set (or shorter than 16 chars). Using a generated secret stored in the data directory. Set JWT_SECRET in production.');
  }
  const file = path.join(dataDir, '.jwt_secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch { /* first run */ }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

// The external ripeness model (Google Colab). Base URL only: /health and /predict are added by the backend.
// Returns '' when unset, still the placeholder, or not a valid http(s) URL.
function normalizeApiUrl(raw) {
  let u = String(raw || '').trim().replace(/^['"]|['"]$/g, '');
  if (!u || /PASTE_|YOUR_/i.test(u)) return '';
  u = u.replace(/\/+$/, '').replace(/\/(predict|health)$/i, '');
  try {
    const p = new URL(u);
    if (p.protocol !== 'https:' && p.protocol !== 'http:') return '';
    return u;
  } catch { return ''; }
}

// The model API address lives in ONE variable: FRUIT_RIPENESS_API_URL (the older name RIPENESS_API_URL still works).
// The value is live-reloaded: if backend/.env changes (e.g. the Colab URL was updated), the new value is used on the
// next request without restarting the server. Falls back to the process environment (e.g. hosting dashboards).
const URL_KEYS = ['FRUIT_RIPENESS_API_URL', 'RIPENESS_API_URL'];
const firstSet = (obj, keys) => { for (const k of keys) if (obj[k] !== undefined && String(obj[k]).trim() !== '') return obj[k]; return undefined; };
let envCache = { mtime: -2, parsed: null };
function liveEnv() {
  try {
    const m = fs.statSync(envFile).mtimeMs;
    if (m !== envCache.mtime) envCache = { mtime: m, parsed: require('dotenv').parse(fs.readFileSync(envFile)) };
    return envCache.parsed;
  } catch { return null; } // no .env file
}
function liveValue(keys) {
  const file = liveEnv();
  const fromFile = file && firstSet(file, keys);
  return fromFile !== undefined ? fromFile : firstSet(process.env, keys);
}
function getRipenessApiUrl() { return normalizeApiUrl(liveValue(URL_KEYS)); }
// Address printed inside QR codes, e.g. http://192.168.1.20:3000 so a phone can open it. Empty = use the browser's address.
function getPublicBaseUrl() {
  const raw = String(liveValue(['PUBLIC_BASE_URL']) || '').trim().replace(/\/+$/, '');
  try { const u = new URL(raw); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin + u.pathname.replace(/\/+$/, '') : ''; } catch { return ''; }
}

const bool = (v, dflt) => (v === undefined || v === '' ? dflt : /^(1|true|yes)$/i.test(String(v)));

module.exports = {
  normalizeApiUrl,
  getRipenessApiUrl,
  getPublicBaseUrl,
  isProd,
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
  dataDir,
  dbPath: process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(dataDir, 'verdant.db'),
  jwtSecret: loadSecret(),
  tokenTtlDays: 7,
  cookieName: 'verdant_token',
  // Demo accounts + the two sample batches. On by default for local use, off by default in production.
  seedDemo: bool(process.env.SEED_DEMO, !isProd),
  trustProxy: process.env.TRUST_PROXY || false,
  requestLog: bool(process.env.REQUEST_LOG, isProd), // one line per request: method, path (no query), status, ms. Never cookies or bodies.
  authRateLimit: Number(process.env.AUTH_RATE_LIMIT) || 30,
  // The frontend.
  frontendDir: path.resolve(process.env.FRONTEND_DIR || path.join(__dirname, '..', '..', 'friend-frontend')),
  ripenessTimeoutMs: Number(process.env.RIPENESS_TIMEOUT_MS) || 55_000,
  maxUploadBytes: 8 * 1024 * 1024,
};
