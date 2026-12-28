'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'verdant-test-'));
process.env.AUTH_RATE_LIMIT = '1000';
process.env.SEED_DEMO = 'false';

const sharp = require('sharp');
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

test('health and unknown api route', async () => {
  const c = client();
  assert.equal((await c.get('/api/health')).status, 200);
  assert.equal((await c.get('/api/nope')).status, 404);
});

test('registration validation, duplicates and login/logout', async () => {
  const c = client();
  assert.equal((await c.post('/api/auth/register', { role: 'admin', loginId: 'abc', fullName: 'Abc', password: 'password123' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { role: 'customer', loginId: 'ab', fullName: 'Abc', password: 'password123' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { role: 'customer', loginId: 'abc def', fullName: 'Abc', password: 'password123' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { role: 'customer', loginId: 'abc', fullName: 'Abc', password: 'short' })).status, 400);

  const ok = await c.post('/api/auth/register', { role: 'customer', loginId: 'Alice', fullName: 'Alice A', password: 'password123' });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.user.role, 'customer');
  assert.match(ok.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(ok.headers.get('set-cookie'), /SameSite=Strict/i);
  assert.equal(ok.json.user.passwordHash, undefined);
  assert.equal((await c.get('/api/auth/me')).json.user.fullName, 'Alice A');

  const other = client();
  assert.equal((await other.post('/api/auth/register', { role: 'customer', loginId: 'alice', fullName: 'X Y', password: 'password123' })).status, 409, 'login ids are case-insensitive');

  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).json.user, null);

  assert.equal((await c.post('/api/auth/login', { role: 'customer', loginId: 'alice', password: 'wrongpass1' })).status, 401);
  assert.equal((await c.post('/api/auth/login', { role: 'farmer', loginId: 'alice', password: 'password123' })).status, 401, 'wrong role cannot log in');
  assert.equal((await c.post('/api/auth/login', { role: 'customer', loginId: 'ALICE', password: 'password123' })).status, 200);
  assert.equal((await c.get('/api/auth/me')).json.user.loginId, 'Alice');
});

test('farmer names must be unique', async () => {
  await signup('farmer', 'uniq1', 'Unique Farm');
  const r = await client().post('/api/auth/register', { role: 'farmer', loginId: 'uniq2', fullName: 'unique farm', password: 'password123' });
  assert.equal(r.status, 409);
});

test('role enforcement', async () => {
  const anon = client();
  assert.equal((await anon.get('/api/batches')).status, 401);
  const cust = await signup('customer', 'rolecust', 'Role Customer');
  assert.equal((await cust.get('/api/batches')).status, 403);
  assert.equal((await cust.post('/api/batches', goodBatch())).status, 403);
  const farmer = await signup('farmer', 'rolefarm', 'Role Farm');
  assert.equal((await farmer.post('/api/batches', goodBatch())).status, 403);
  assert.equal((await farmer.get('/api/farmers')).status, 403);
  const ret = await signup('retailer', 'roleret', 'Role Retailer');
  assert.equal((await ret.post('/api/reviews', { fruit: 'x', rating: 5, comment: 'y' })).status, 403);
  assert.equal((await ret.upload('/api/ripeness', new FormData())).status, 403);
});

test('batch CRUD, server-side ids, computed Brix and ownership', async () => {
  const a = await signup('retailer', 'retA', 'Retailer A');
  const b = await signup('retailer', 'retB', 'Retailer B');

  const bad = await a.post('/api/batches', goodBatch({ readings: [] }));
  assert.equal(bad.status, 400);
  assert.equal((await a.post('/api/batches', goodBatch({ grade: 'Z' }))).status, 400);
  assert.equal((await a.post('/api/batches', goodBatch({ quantity: -5 }))).status, 400);
  assert.equal((await a.post('/api/batches', goodBatch({ packagingDate: '2026-02-31' }))).status, 400);
  assert.equal((await a.post('/api/batches', goodBatch({ readings: [12, 'x'] }))).status, 400);

  const c1 = await a.post('/api/batches', goodBatch({ sweetness: 99 }));
  assert.equal(c1.status, 201);
  assert.match(c1.json.batch.id, /^FR-\d+$/);
  assert.equal(c1.json.batch.sweetness, 13, 'sweetness is computed from the readings, not trusted from the client');
  const c2 = await b.post('/api/batches', goodBatch({ batch: 'BT-2' }));
  assert.equal(Number(c2.json.batch.id.slice(3)), Number(c1.json.batch.id.slice(3)) + 1, 'ids are sequential across retailers');

  assert.equal((await a.get('/api/batches')).json.batches.length, 1, 'retailers only see their own batches');

  const id = c1.json.batch.id;
  assert.equal((await b.put(`/api/batches/${id}`, goodBatch())).status, 404, 'other retailer cannot edit');
  assert.equal((await b.del(`/api/batches/${id}`)).status, 404, 'other retailer cannot delete');

  const upd = await a.put(`/api/batches/${id}`, goodBatch({ fruit: 'Pear', readings: [10, 12] }));
  assert.equal(upd.status, 200);
  assert.equal(upd.json.batch.fruit, 'Pear');
  assert.equal(upd.json.batch.sweetness, 11);
  assert.equal(upd.json.batch.id, id);

  assert.equal((await a.del(`/api/batches/${id}`)).status, 200);
  assert.equal((await a.get('/api/batches')).json.batches.length, 0);
});

test('farmer sees only batches supplied under their name', async () => {
  const farmer = await signup('farmer', 'visfarm', 'Visible Farm');
  const ret = await signup('retailer', 'visret', 'Visible Retailer');
  const names = (await ret.get('/api/farmers')).json.farmers;
  assert.ok(names.includes('Visible Farm'));
  await ret.post('/api/batches', goodBatch({ supplier: 'visible farm', batch: 'VF-1' }));
  await ret.post('/api/batches', goodBatch({ supplier: 'Someone Else', batch: 'VF-2' }));
  const seen = (await farmer.get('/api/batches')).json.batches;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].batch, 'VF-1');
  assert.equal(seen[0].farmerPrice, 50);
  assert.equal(seen[0].retailPrice, 80);
});

test('public quality passport hides prices and finds by id or batch number', async () => {
  const ret = await signup('retailer', 'pubret', 'Public Retailer');
  const made = (await ret.post('/api/batches', goodBatch({ batch: 'PUB-77', supplier: 'Pub Farm' }))).json.batch;
  const anon = client();
  for (const ref of [made.id, made.id.toLowerCase(), 'pub-77']) {
    const r = await anon.get('/api/public/batches/' + encodeURIComponent(ref));
    assert.equal(r.status, 200, ref);
    assert.equal(r.json.batch.id, made.id);
    assert.equal(r.json.batch.farmerPrice, undefined);
    assert.equal(r.json.batch.retailPrice, undefined);
    assert.deepEqual(r.json.batch.readings, [12, 13, 14]);
  }
  assert.equal((await anon.get('/api/public/batches/FR-0000')).status, 404);
});

test('reviews: customer only, name from account, batch validated', async () => {
  const ret = await signup('retailer', 'revret', 'Review Retailer');
  const made = (await ret.post('/api/batches', goodBatch({ batch: 'REV-1' }))).json.batch;
  const cust = await signup('customer', 'revcust', 'Real Name');

  assert.equal((await client().post('/api/reviews', { fruit: 'Apple', rating: 5, comment: 'nice' })).status, 401);
  assert.equal((await cust.post('/api/reviews', { fruit: 'Apple', rating: 9, comment: 'nice' })).status, 400);
  assert.equal((await cust.post('/api/reviews', { fruit: 'Apple', rating: 4.5, comment: 'nice' })).status, 400);
  assert.equal((await cust.post('/api/reviews', { fruit: 'Apple', rating: 5, comment: '   ' })).status, 400);
  assert.equal((await cust.post('/api/reviews', { fruit: 'Apple', rating: 5, comment: 'nice', batch: 'NOPE-1' })).status, 400);

  const ok = await cust.post('/api/reviews', { fruit: 'Apple', rating: 4, comment: '<b>Crisp</b>', batch: 'rev-1', name: 'Spoofed Name' });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.review.name, 'Real Name');
  assert.equal(ok.json.review.batch, made.id);
  assert.equal(ok.json.review.comment, '<b>Crisp</b>', 'stored verbatim; the UI escapes on render');

  const list = (await client().get('/api/reviews')).json;
  assert.ok(list.count >= 1);
  assert.equal(typeof list.average, 'number');
  assert.equal(list.reviews[0].name, 'Real Name');
});

test('malformed JSON gets a 400, not a crash', async () => {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
});
