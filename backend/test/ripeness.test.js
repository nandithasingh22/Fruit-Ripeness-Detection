'use strict';
// Tests for the /api/ripeness proxy.
// NOTE: the "model" here is a local CONTRACT STUB that imitates the documented API shape
// (GET /health, POST /predict multipart image+fruit). These tests verify OUR proxy logic only.
// They say nothing about the real Colab model's accuracy or availability.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'verdant-rip-'));
process.env.SEED_DEMO = 'false';
process.env.AUTH_RATE_LIMIT = '1000';

const sharp = require('sharp');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

const state = { url: '', respond: null, seen: [] };
let stub, app, db, base, png, jpg;

before(async () => {
  stub = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'GET' && req.url === '/health') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ status: state.healthStatus || 'up' }));
      }
      if (req.method === 'POST' && req.url === '/predict') {
        const raw = Buffer.concat(chunks).toString('latin1');
        const fruit = (raw.match(/name="fruit"\r\n\r\n([^\r]+)/) || [])[1];
        const fileName = (raw.match(/name="image"; filename="([^"]+)"/) || [])[1];
        state.seen.push({ fruit, fileName, multipart: /^multipart\/form-data; boundary=/.test(req.headers['content-type'] || '') });
        const r = state.respond(fruit);
        const send = () => { res.statusCode = r.http || 200; res.setHeader('content-type', 'application/json'); res.end(r.raw !== undefined ? r.raw : JSON.stringify(r.json)); };
        return r.delay ? setTimeout(send, r.delay) : send();
      }
      res.statusCode = 404; res.end();
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  state.url = `http://127.0.0.1:${stub.address().port}`;

  db = openDb(':memory:');
  app = createApp(db, { ripeness: { getUrl: () => state.url, timeoutMs: 600, rateLimit: 1000 } }).listen(0);
  await new Promise((r) => app.once('listening', r));
  base = `http://127.0.0.1:${app.address().port}`;

  const raw = { create: { width: 120, height: 90, channels: 3, background: '#d6a21e' } };
  png = await sharp(raw).png().toBuffer();
  jpg = await sharp(raw).jpeg().toBuffer();
});
after(() => { stub.closeAllConnections?.(); stub.close(); app.close(); db.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    const isForm = body instanceof FormData;
    if (body && !isForm) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: isForm ? body : body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let json = null; try { json = await res.json(); } catch { /* none */ }
    return { status: res.status, json };
  };
  return { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b) };
}
async function signup(role, loginId, fullName) {
  const c = client();
  const r = await c.post('/api/auth/register', { role, loginId, fullName, password: 'password123' });
  assert.equal(r.status, 201);
  return c;
}
const form = (fields = {}, file = { buf: png, type: 'image/png', name: 'photo.jpg' }) => {
  const f = new FormData();
  for (const [k, val] of Object.entries(fields)) f.append(k, val);
  if (file) f.append('image', new Blob([file.buf], { type: file.type }), file.name);
  return f;
};
const OK_MANGO = { status: 'ok', fruit: 'mango', stage: 'Ripe', brix: 16.2, sweetness_label: 'Sweet', confidence: 0.93, message: 'Looks ripe.\nTip: store at room temperature.' };
const OK_BANANA = { status: 'ok', fruit: 'banana', stage: 'Half_Ripe', brix: 12.4, sweetness_label: 'Mildly sweet', confidence: 0.61, message: 'Half ripe banana.' };

test('requires a signed-in customer', async () => {
  state.respond = () => ({ json: OK_MANGO });
  assert.equal((await client().post('/api/ripeness', form({ fruit: 'mango' }))).status, 401);
  const farmer = await signup('farmer', 'rf1', 'Rip Farm');
  assert.equal((await farmer.post('/api/ripeness', form({ fruit: 'mango' }))).status, 403);
  const retailer = await signup('retailer', 'rr1', 'Rip Retailer');
  assert.equal((await retailer.get('/api/ripeness/health')).status, 403);
});

test('mango and banana: status ok is passed through, fruit lowercase, photo.jpg multipart, message verbatim', async () => {
  const c = await signup('customer', 'rc1', 'Rip Customer');
  state.seen = [];
  state.respond = (fruit) => ({ json: fruit === 'mango' ? OK_MANGO : OK_BANANA });
  const m = await c.post('/api/ripeness', form({ fruit: 'Mango' }));
  assert.equal(m.status, 200, JSON.stringify(m.json));
  assert.equal(m.json.prediction.status, 'ok');
  assert.equal(m.json.prediction.stage, 'Ripe');
  assert.equal(m.json.prediction.brix, 16.2);
  assert.equal(m.json.prediction.sweetness_label, 'Sweet');
  assert.equal(m.json.prediction.message, OK_MANGO.message, 'message must be unchanged');
  const b = await c.post('/api/ripeness', form({ fruit: 'banana' }, { buf: jpg, type: 'image/jpeg', name: 'whatever.jpg' }));
  assert.equal(b.json.prediction.stage, 'Half_Ripe');
  assert.deepEqual(state.seen.map((s) => s.fruit), ['mango', 'banana']);
  assert.ok(state.seen.every((s) => s.fileName === 'photo.jpg' && s.multipart));
});

test('possibly_spoiled: message kept, no Brix exposed or stored', async () => {
  const c = await signup('customer', 'rc2', 'Rip Customer 2');
  state.respond = () => ({ json: { status: 'possibly_spoiled', fruit: 'mango', stage: null, brix: 14.0, sweetness_label: 'Sweet', confidence: 0.8, message: 'This mango may be spoiled. Do not eat it if unsure.' } });
  const r = await c.post('/api/ripeness', form({ fruit: 'mango' }));
  assert.equal(r.status, 200);
  assert.equal(r.json.prediction.status, 'possibly_spoiled');
  assert.equal(r.json.prediction.brix, null);
  assert.equal(r.json.prediction.sweetness_label, null);
  assert.equal(r.json.prediction.message, 'This mango may be spoiled. Do not eat it if unsure.');
  const row = db.prepare("SELECT brix FROM ripeness_predictions WHERE status='possibly_spoiled'").get();
  assert.equal(row.brix, null);
});

test('not_sure is returned and stored; "error" status (even with HTTP 200) is returned but not stored', async () => {
  const c = await signup('customer', 'rc3', 'Rip Customer 3');
  state.respond = () => ({ json: { status: 'not_sure', message: 'Not sure. Try another photo.' } });
  const ns = await c.post('/api/ripeness', form({ fruit: 'banana' }));
  assert.equal(ns.json.prediction.status, 'not_sure');
  assert.equal(ns.json.saved, true);
  const before = db.prepare('SELECT COUNT(*) n FROM ripeness_predictions').get().n;
  state.respond = () => ({ http: 200, json: { status: 'error', message: 'No fruit detected in the image.' } });
  const er = await c.post('/api/ripeness', form({ fruit: 'banana' }));
  assert.equal(er.status, 200, 'HTTP 200 + status:error is passed to the UI as a result');
  assert.equal(er.json.prediction.status, 'error');
  assert.equal(er.json.prediction.message, 'No fruit detected in the image.');
  assert.equal(er.json.saved, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ripeness_predictions').get().n, before);
});

test('HTTP 422 carrying a JSON error body is handled by its status field', async () => {
  const c = await signup('customer', 'rc4', 'Rip Customer 4');
  state.respond = () => ({ http: 422, json: { status: 'error', message: 'Invalid fruit.' } });
  const r = await c.post('/api/ripeness', form({ fruit: 'mango' }));
  assert.equal(r.status, 200);
  assert.equal(r.json.prediction.status, 'error');
  assert.equal(r.json.prediction.message, 'Invalid fruit.');
});

test('unusable upstream replies become a safe 502 (no internals leaked)', async () => {
  const c = await signup('customer', 'rc5', 'Rip Customer 5');
  for (const reply of [{ raw: '<html>oops</html>' }, { raw: '' }, { json: { hello: 'world' } }, { json: { status: 'weird', message: 'x' } },
    { json: { status: 'ok', message: 'x' } }, { http: 500, raw: 'Internal Server Error' }]) {
    state.respond = () => reply;
    const r = await c.post('/api/ripeness', form({ fruit: 'mango' }));
    assert.equal(r.status, 502, JSON.stringify(reply));
    assert.equal(r.json.code, 'bad_response');
    assert.doesNotMatch(JSON.stringify(r.json), /html|Internal Server|127\.0\.0\.1/);
  }
});

test('service offline, timeout and not-configured are reported distinctly', async () => {
  const c = await signup('customer', 'rc6', 'Rip Customer 6');
  const good = state.url;
  state.url = 'http://127.0.0.1:1'; // nothing listens here
  let r = await c.post('/api/ripeness', form({ fruit: 'mango' }));
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'unavailable');
  assert.equal(r.json.error, 'The service is unavailable right now. Please try again later.');
  assert.equal((await c.get('/api/ripeness/health')).json.available, false);

  state.url = good; state.respond = () => ({ json: OK_MANGO, delay: 1500 });
  r = await c.post('/api/ripeness', form({ fruit: 'mango' }));
  assert.equal(r.status, 504);
  assert.equal(r.json.code, 'timeout');

  state.url = '';
  r = await c.post('/api/ripeness', form({ fruit: 'mango' }));
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'not_configured');
  assert.deepEqual((await c.get('/api/ripeness/health')).json, { available: false, configured: false });
  state.url = good;
});

test('health check reflects the model API', async () => {
  const c = await signup('customer', 'rc7', 'Rip Customer 7');
  state.healthStatus = 'up';
  assert.deepEqual((await c.get('/api/ripeness/health')).json, { available: true, configured: true });
  state.healthStatus = 'down';
  assert.equal((await c.get('/api/ripeness/health')).json.available, false);
  state.healthStatus = 'up';
});

test('input validation happens on the server', async () => {
  const c = await signup('customer', 'rc8', 'Rip Customer 8');
  state.respond = () => { throw new Error('model must not be called for invalid input'); };
  assert.equal((await c.post('/api/ripeness', form({}))).status, 400, 'missing fruit');
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'apple' }))).status, 400, 'unsupported fruit');
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'mango' }, null))).status, 400, 'no image');
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'mango' }, { buf: Buffer.alloc(0), type: 'image/png', name: 'a.png' }))).status, 400, 'empty file');
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'mango' }, { buf: Buffer.from('GIF89a not really'), type: 'image/png', name: 'a.png' }))).status, 400, 'not an image');
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'mango' }, { buf: Buffer.from('<?xml?><svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/jpeg', name: 'a.jpg' }))).status, 400, 'svg disguised as jpg');
  const webp = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).webp().toBuffer();
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'mango' }, { buf: webp, type: 'image/jpeg', name: 'a.jpg' }))).status, 400, 'webp is not accepted');
  const big = await c.post('/api/ripeness', form({ fruit: 'mango' }, { buf: Buffer.alloc(8 * 1024 * 1024 + 10), type: 'image/png', name: 'big.png' }));
  assert.equal(big.status, 400);
  assert.match(big.json.error, /8 MB/);
  assert.equal((await c.post('/api/ripeness', form({ fruit: 'mango', batch: 'NOPE-9' }))).status, 400, 'unknown batch');
});

test('saved rows: batch link, de-duplication and own-history only', async () => {
  const ret = await signup('retailer', 'rr2', 'Batch Retailer');
  const created = await ret.post('/api/batches', { fruit: 'Banana', variety: 'Robusta', supplier: 'X', batch: 'BT-RIP-1', quantity: 10, shelfLife: '5 days', packagingDate: '2026-12-01', storageTemp: 13, freshness: 'Fresh', grade: 'B', readings: [12], farmerPrice: 10, retailPrice: 20, retailer: 'R' });
  const batchId = created.json.batch.id;
  const c = await signup('customer', 'rc9', 'Rip Customer 9');
  const other = await signup('customer', 'rc10', 'Rip Customer 10');
  state.respond = () => ({ json: OK_BANANA });
  const a = await c.post('/api/ripeness', form({ fruit: 'banana', batch: 'bt-rip-1' }));
  assert.equal(a.json.saved, true);
  const again = await c.post('/api/ripeness', form({ fruit: 'banana', batch: 'bt-rip-1' }));
  assert.equal(again.json.id, a.json.id, 'identical photo + result is not stored twice');
  const row = db.prepare('SELECT * FROM ripeness_predictions WHERE id = ?').get(a.json.id);
  assert.equal(row.batch_id, batchId);
  assert.equal(row.fruit, 'banana');
  assert.equal(row.image_sha256.length, 64);
  await other.post('/api/ripeness', form({ fruit: 'banana' }));
  const mine = (await c.get('/api/ripeness')).json.predictions;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].batch_id, batchId);
});

test('demo seed uses Banana (not Apple) and migrates an untouched old demo row on startup', async () => {
  const { seedDemo } = require('../src/db');
  const file = path.join(process.env.DATA_DIR, 'migrate.db');
  const d = openDb(file);
  seedDemo(d);
  assert.equal(d.prepare("SELECT fruit FROM batches WHERE id='FR-1001'").get().fruit, 'Banana');
  assert.equal(d.prepare("SELECT COUNT(*) n FROM batches WHERE fruit='Apple'").get().n, 0);
  // simulate a database created by the earlier version (Apple demo row), plus a user-edited look-alike
  d.prepare("UPDATE batches SET fruit='Apple', variety='Royal Gala', shelf_life='12 days', storage_temp=4, farmer_price=80, retail_price=120 WHERE id='FR-1001'").run();
  d.prepare("UPDATE batches SET fruit='Apple' WHERE id='FR-1002'").run(); // not the demo Apple row: must NOT be touched
  d.close();
  const d2 = openDb(file);
  const r = d2.prepare("SELECT fruit, variety, farmer_price FROM batches WHERE id='FR-1001'").get();
  assert.deepEqual({ ...r }, { fruit: 'Banana', variety: 'Robusta', farmer_price: 40 });
  assert.equal(d2.prepare("SELECT fruit FROM batches WHERE id='FR-1002'").get().fruit, 'Apple', 'other rows are left alone');
  d2.close();
});
