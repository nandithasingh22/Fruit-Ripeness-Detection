#!/usr/bin/env node
// Makes a consistent copy of the SQLite database (safe while the server is running).
//   npm run backup-db            -> <data folder>/backups/verdant-YYYY-MM-DD-HHMMSS.db
//   node scripts/backup-db.js C:\backups
// Restore: stop the server, copy the backup file over verdant.db, start the server.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../src/config');

if (!fs.existsSync(config.dbPath)) { console.error('No database found at ' + config.dbPath); process.exit(1); }
const outDir = path.resolve(process.argv[2] || path.join(path.dirname(config.dbPath), 'backups'));
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const out = path.join(outDir, `verdant-${stamp}.db`);
const db = new DatabaseSync(config.dbPath);
try { db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); } finally { db.close(); }
const check = new DatabaseSync(out, { readOnly: true });
const ok = check.prepare('PRAGMA integrity_check').get();
const users = check.prepare('SELECT COUNT(*) c FROM users').get().c, batches = check.prepare('SELECT COUNT(*) c FROM batches').get().c;
check.close();
console.log(`Backup written: ${out}\nIntegrity: ${Object.values(ok)[0]}   users: ${users}   batches: ${batches}   size: ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
