import { openDb } from './db.js';
import { createApp } from './app.js';

const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '127.0.0.1';
const db = openDb(process.env.DB_PATH || 'data/chw.db');
const server = createApp(db, { trustProxy: process.env.TRUST_PROXY === '1', log: (e) => console.error(new Date().toISOString(), e) });

server.listen(port, host, () => {
  console.log(`Community Health Worker app: http://${host}:${port}`);
  if (!db.get('SELECT 1 FROM users LIMIT 1')) console.log('No users yet. Run "npm run create-admin -- <username> <full name>".');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeIdleConnections();
  });
}
