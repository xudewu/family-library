'use strict';

/** 独立运行后端（开发调试 / 端到端测试用）：node server/standalone.cjs */

const path = require('node:path');
const { createApp } = require('./app.cjs');

const port = Number(process.env.PORT || 4173);
const dataDir = process.env.FAMILY_SHELF_DATA || path.join(__dirname, '..', 'data');
const { app, db } = createApp({ dataDir });

app.locals.mobilePort = port;
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`[family-shelf] http://127.0.0.1:${port}  data=${dataDir}`);
});

function shutdown() {
  server.close(() => {
    try { app.locals.backupManager?.close(); } catch { /* ignore */ }
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
