import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';

connectDB()
  .then(() => {
    app.listen(env.PORT, () => console.log(`[server] EcoCycle API listening on port ${env.PORT}`));
  })
  .catch((err) => {
    console.error('[server] Failed to start', err);
    process.exit(1);
  });
