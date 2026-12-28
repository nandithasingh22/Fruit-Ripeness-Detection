'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'verdant-test-'));
process.env.AUTH_RATE_LIMIT = '1000';
process.env.SEED_DEMO = 'false';

const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

let server, base, db;

before(async () => {
  db = openDb(':memory:');
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); db.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

// Tiny client that keeps its own cookie jar (one per "browser").
function client() {
  let cookie = '';
  const call = async (method, url, body, raw) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body && !raw) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /verdant_token=;/.test(set) || /Expires=Thu, 01 Jan 1970/.test(set) ? '' : set.split(';')[0];
    let json = null;
    try { json = await res.json(); } catch { /* none */ }
    return { status: res.status, json, headers: res.headers };
  };
  return { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b), put: (u, b) => call('PUT', u, b), del: (u) => call('DELETE', u), upload: (u, form) => call('POST', u, form, true) };
}

const goodBatch = (over = {}) => ({
  fruit: 'Apple', variety: 'Fuji', supplier: 'Hill Farm', batch: 'BT-1', quantity: 100, shelfLife: '10 days',
  packagingDate: '2026-12-01', storageTemp: 4, freshness: 'Fresh', grade: 'A', readings: [12, 13, 14],
  farmerPrice: 50, retailPrice: 80, retailer: 'Shop A', ...over,
});

async function signup(role, loginId, fullName, password = 'password123') {
  const c = client();
  const r = await c.post('/api/auth/register', { role, loginId, fullName, password });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return c;
}


test('each batch gets its own Fruit ID, and the public report matches that batch only', async () => {
  const ret = await signup('retailer', 'qrret', 'QR Retailer');
  const a = (await ret.post('/api/batches', goodBatch({ fruit: 'Mango', variety: 'Alphonso', batch: 'QR-A' }))).json.batch;
  const b = (await ret.post('/api/batches', goodBatch({ fruit: 'Banana', variety: 'Robusta', batch: 'QR-B' }))).json.batch;
  assert.notEqual(a.id, b.id);
  const anon = client();
  const ra = (await anon.get('/api/public/batches/' + a.id)).json.batch;
  const rb = (await anon.get('/api/public/batches/' + b.id)).json.batch;
  assert.equal(ra.fruit, 'Mango'); assert.equal(ra.batch, 'QR-A');
  assert.equal(rb.fruit, 'Banana'); assert.equal(rb.batch, 'QR-B');
});

test('public report is open to everyone, has the label fields, and leaks no prices or private data', async () => {
  const ret = await signup('retailer', 'qrret2', 'Shop Two');
  const made = (await ret.post('/api/batches', goodBatch({ batch: 'QR-PUB', retailer: 'Shop Two' }))).json.batch;
  const r = await client().get('/api/public/batches/' + made.id);
  assert.equal(r.status, 200);
  const b = r.json.batch;
  for (const k of ['id', 'fruit', 'variety', 'batch', 'supplier', 'retailer', 'grade', 'freshness', 'shelfLife', 'packagingDate', 'storageTemp', 'sweetness', 'readings']) assert.ok(b[k] !== undefined, 'missing ' + k);
  assert.equal(b.sweetness, 13);                       // average of 12,13,14
  const text = JSON.stringify(r.json);
  for (const secret of ['farmerPrice', 'retailPrice', 'password', 'ownerId', 'owner_id', 'userId', 'user_id']) assert.ok(!text.includes(secret), 'leaked ' + secret);
  assert.ok(r.json.reviews && r.json.reviews.count === 0);
});

test('public report includes reviews for that batch only', async () => {
  const ret = await signup('retailer', 'qrret3', 'Shop Three');
  const a = (await ret.post('/api/batches', goodBatch({ batch: 'QR-R1' }))).json.batch;
  const b = (await ret.post('/api/batches', goodBatch({ batch: 'QR-R2' }))).json.batch;
  const cust = await signup('customer', 'qrcust', 'Asha K');
  assert.equal((await cust.post('/api/reviews', { fruit: 'Apple', rating: 5, comment: 'Lovely', batch: a.batch })).status, 201);
  assert.equal((await cust.post('/api/reviews', { fruit: 'Apple', rating: 3, comment: 'Okay', batch: a.batch })).status, 201);
  const ra = (await client().get('/api/public/batches/' + a.id)).json.reviews;
  assert.equal(ra.count, 2); assert.equal(ra.average, 4);
  assert.ok(ra.items.every((x) => x.name && x.rating && x.comment && x.createdAt));
  assert.equal(JSON.stringify(ra).includes('userId'), false);
  assert.equal((await client().get('/api/public/batches/' + b.id)).json.reviews.count, 0);
});

test('invalid, nonexistent and deleted batches give a clear 404; bad references never crash', async () => {
  const ret = await signup('retailer', 'qrret4', 'Shop Four');
  const made = (await ret.post('/api/batches', goodBatch({ batch: 'QR-DEL' }))).json.batch;
  const anon = client();
  assert.equal((await anon.get('/api/public/batches/' + made.id)).status, 200);
  assert.equal((await ret.del('/api/batches/' + made.id)).status, 200);
  const gone = await anon.get('/api/public/batches/' + made.id);
  assert.equal(gone.status, 404);
  assert.match(gone.json.error || gone.json.message || '', /could not find a batch/i);
  for (const ref of ['FR-999999', 'not-a-label', "'; DROP TABLE batches;--", '%00', 'a'.repeat(300)]) {
    const r = await anon.get('/api/public/batches/' + encodeURIComponent(ref));
    assert.ok([400, 404].includes(r.status), ref.slice(0, 20) + ' -> ' + r.status);
  }
});

test('a batch number shared by two retailers is ambiguous (409) but the Fruit ID still works', async () => {
  const r1 = await signup('retailer', 'qrdup1', 'Dup One');
  const r2 = await signup('retailer', 'qrdup2', 'Dup Two');
  const a = (await r1.post('/api/batches', goodBatch({ batch: 'SAME-1', fruit: 'Mango' }))).json.batch;
  const b = (await r2.post('/api/batches', goodBatch({ batch: 'SAME-1', fruit: 'Banana' }))).json.batch;
  const anon = client();
  assert.equal((await anon.get('/api/public/batches/SAME-1')).status, 409);
  assert.equal((await anon.get('/api/public/batches/' + a.id)).json.batch.fruit, 'Mango');
  assert.equal((await anon.get('/api/public/batches/' + b.id)).json.batch.fruit, 'Banana');
});

test('/api/config exposes only the public QR base address, never the model URL', async () => {
  const r = await client().get('/api/config');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json), ['publicBaseUrl']);
  assert.equal(typeof r.json.publicBaseUrl, 'string');
  assert.ok(!JSON.stringify(r.json).includes('trycloudflare'));
});
