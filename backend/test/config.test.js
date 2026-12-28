'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Uses a temporary env file (ENV_FILE) so it works even when you have your own backend/.env.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdant-cfg-'));
const envPath = path.join(dir, 'test.env');
process.env.ENV_FILE = envPath;
for (const k of ['FRUIT_RIPENESS_API_URL', 'RIPENESS_API_URL', 'PUBLIC_BASE_URL']) delete process.env[k];
const config = require('../src/config');
const bump = (n) => { const t = new Date(Date.now() + n * 5000); fs.utimesSync(envPath, t, t); };

test('API URL: new variable name, old name, live reload, placeholder', () => {
  try {
    assert.equal(config.getRipenessApiUrl(), '', 'no file, no variable');
    fs.writeFileSync(envPath, 'FRUIT_RIPENESS_API_URL=https://first.example.trycloudflare.com\n'); bump(1);
    assert.equal(config.getRipenessApiUrl(), 'https://first.example.trycloudflare.com');
    fs.writeFileSync(envPath, 'FRUIT_RIPENESS_API_URL="https://second.example.trycloudflare.com/predict/"\n'); bump(2);
    assert.equal(config.getRipenessApiUrl(), 'https://second.example.trycloudflare.com', 'quotes, /predict and trailing slash are cleaned');
    fs.writeFileSync(envPath, 'RIPENESS_API_URL=https://old-name.example.com\n'); bump(3);
    assert.equal(config.getRipenessApiUrl(), 'https://old-name.example.com', 'older variable name still works');
    fs.writeFileSync(envPath, 'RIPENESS_API_URL=https://old.example.com\nFRUIT_RIPENESS_API_URL=https://new.example.com\n'); bump(4);
    assert.equal(config.getRipenessApiUrl(), 'https://new.example.com', 'new name wins');
    fs.writeFileSync(envPath, 'FRUIT_RIPENESS_API_URL=PASTE_YOUR_FRIENDS_ACTUAL_API_URL_HERE\n'); bump(5);
    assert.equal(config.getRipenessApiUrl(), '', 'placeholder counts as not configured');
  } finally { /* temp dir removed below */ }
});

test('PUBLIC_BASE_URL is cleaned and validated', () => {
  fs.writeFileSync(envPath, 'PUBLIC_BASE_URL=http://192.168.1.20:3000/\n'); bump(6);
  assert.equal(config.getPublicBaseUrl(), 'http://192.168.1.20:3000');
  fs.writeFileSync(envPath, 'PUBLIC_BASE_URL=javascript:alert(1)\n'); bump(7);
  assert.equal(config.getPublicBaseUrl(), '');
  fs.writeFileSync(envPath, 'PUBLIC_BASE_URL=not a url\n'); bump(8);
  assert.equal(config.getPublicBaseUrl(), '');
  fs.rmSync(dir, { recursive: true, force: true });
});
