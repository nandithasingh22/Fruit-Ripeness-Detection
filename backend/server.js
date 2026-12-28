'use strict';
const config = require('./src/config');
const { openDb, seedDemo, DEMO_PASSWORD } = require('./src/db');
const { createApp } = require('./src/app');

const db = openDb();
if (config.seedDemo && seedDemo(db)) {
  console.log('[seed] Created demo accounts (password for all: ' + DEMO_PASSWORD + ')');
  console.log('[seed]   farmer: greenvalley | sunrise   retailer: harvest | dailybasket   customer: demo');
}

const app = createApp(db);
const server = app.listen(config.port, config.host, () => {
  console.log(`Verdant is running  ->  http://localhost:${config.port}`);
});

function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
