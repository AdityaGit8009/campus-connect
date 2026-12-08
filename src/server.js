import 'dotenv/config';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { initIndexes } from './models.js';
if (!process.env.MONGODB_URI)
  throw new Error('MONGODB_URI is required. Copy .env.example to .env.');
await mongoose.connect(process.env.MONGODB_URI);
await initIndexes();
const app = createApp({
  mongoUrl: process.env.MONGODB_URI,
  secret: process.env.SESSION_SECRET,
  production: process.env.NODE_ENV === 'production',
  uploadDir: process.env.UPLOAD_DIR,
  uploadStorage: process.env.UPLOAD_STORAGE,
  trustProxy: process.env.TRUST_PROXY === '1',
});
const server = app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () =>
  console.log('Campus Connect listening on port ' + (process.env.PORT || 3000)),
);
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => process.exit(1), 10000).unref();
  server.close(async (closeError) => {
    try {
      await mongoose.disconnect();
      if (closeError) throw closeError;
      process.exit(0);
    } catch (error) {
      console.error('Campus Connect shutdown failed:', error);
      process.exit(1);
    }
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
