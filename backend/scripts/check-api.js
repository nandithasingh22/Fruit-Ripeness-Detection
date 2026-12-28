#!/usr/bin/env node
// Checks the REAL fruit-ripeness API configured in backend/.env (FRUIT_RIPENESS_API_URL).
// It uses the same address and the same request format as the app's /api/ripeness route.
//
//   npm run check-api                                   -> health check only
//   node scripts/check-api.js mango  C:\photos\mango.jpg  -> health check + a real prediction
//   node scripts/check-api.js banana C:\photos\banana.png
//
// Nothing is invented here: the output is exactly what the API answered.
const fs = require('node:fs');
const path = require('node:path');
const { getRipenessApiUrl } = require('../src/config');

const MAX = 8 * 1024 * 1024;
const [fruitArg, fileArg] = process.argv.slice(2);

function fail(msg) { console.error('\n✗ ' + msg); process.exitCode = 1; }

async function call(url, init, ms = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal, redirect: 'error' }); }
  finally { clearTimeout(timer); }
}

(async () => {
  const base = getRipenessApiUrl();
  if (!base) return fail('FRUIT_RIPENESS_API_URL is not set in backend/.env (or it still holds the placeholder). Copy .env.example to .env and paste the API address.');
  console.log('API address from backend/.env: ' + base);

  // 1) health
  try {
    const r = await call(base + '/health', { method: 'GET' }, 20000);
    const text = await r.text();
    console.log(`GET /health -> HTTP ${r.status} ${text.slice(0, 200)}`);
    if (!r.ok) return fail('The health check failed. Ask your friend to confirm the Colab notebook is still running and the address is current (the address changes every time the tunnel restarts).');
    console.log('✓ API is reachable.');
  } catch (e) {
    return fail('Could not reach the API (' + (e.cause && e.cause.code || e.name + ': ' + e.message) + '). The Colab notebook may be stopped, the tunnel address may have changed, or this computer is offline.');
  }

  if (!fruitArg) { console.log('\nTip: add a fruit and a photo to test a prediction:\n  node scripts/check-api.js mango C:\\path\\to\\photo.jpg'); return; }

  // 2) prediction
  const fruit = String(fruitArg).toLowerCase();
  if (!['mango', 'banana'].includes(fruit)) return fail('Fruit must be "mango" or "banana".');
  if (!fileArg) return fail('Give the path to a JPG or PNG photo, e.g.  node scripts/check-api.js ' + fruit + ' C:\\photos\\' + fruit + '.jpg');
  const file = path.resolve(fileArg);
  if (!fs.existsSync(file)) return fail('File not found: ' + file);
  const buf = fs.readFileSync(file);
  if (buf.length > MAX) return fail('The photo is larger than 8 MB.');
  const isPng = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
  if (!isPng && !isJpg) return fail('Only JPG or PNG photos are supported.');

  const form = new FormData();
  form.append('image', new Blob([buf], { type: isPng ? 'image/png' : 'image/jpeg' }), 'photo.jpg');
  form.append('fruit', fruit);
  try {
    console.log(`\nPOST /predict  fruit=${fruit}  file=${path.basename(file)} (${(buf.length / 1024).toFixed(0)} KB)`);
    const t0 = Date.now();
    const r = await call(base + '/predict', { method: 'POST', body: form });
    const text = await r.text();
    console.log(`HTTP ${r.status} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    let j; try { j = JSON.parse(text); } catch { console.log(text.slice(0, 500)); return fail('The API did not return JSON.'); }
    console.log(JSON.stringify(j, null, 2));
    const known = ['ok', 'possibly_spoiled', 'not_sure', 'error'];
    if (!known.includes(j.status)) return fail('Unexpected "status" value: ' + JSON.stringify(j.status));
    if (j.status === 'ok') console.log(`\n✓ status ok. Stage: ${j.stage}; about ${j.brix} °Brix (${j.sweetness_label}). Brix is an estimate from a photo, not a lab measurement.`);
    else console.log(`\nstatus "${j.status}" is a valid answer; the app shows its message to the customer.`);
  } catch (e) {
    fail('The prediction request failed (' + (e.name === 'AbortError' ? 'timed out after 60 s' : e.message) + ').');
  }
})();
