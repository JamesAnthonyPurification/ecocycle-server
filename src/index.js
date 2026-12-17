import express from 'express';
import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';

/**
 * Entry point for both environments:
 *  - Vercel (serverless): the exported app handles each request; the DB connection is
 *    opened on the first request and reused by warm function instances.
 *  - Local / traditional hosting: connect first, then listen on PORT.
 */
const server = express();
server.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    next(err);
  }
});
server.use(app);

if (!process.env.VERCEL) {
  connectDB()
    .then(() => {
      server.listen(env.PORT, () => console.log(`[server] EcoCycle API listening on port ${env.PORT}`));
    })
    .catch((err) => {
      console.error('[server] Failed to start', err);
      process.exit(1);
    });
}

export default server;
