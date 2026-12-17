import mongoose from 'mongoose';
import { MongoClient } from 'mongodb';
import { env } from './env.js';

// Cached promises so concurrent requests (and warm serverless instances) share one connection.
let connecting;
let nativeClientPromise;

export async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (!connecting) {
    connecting = mongoose
      .connect(env.MONGODB_URI, { dbName: env.DB_NAME })
      .then((m) => {
        console.log(`[db] Connected to MongoDB (${env.DB_NAME})`);
        return m.connection;
      })
      .catch((err) => {
        connecting = undefined; // allow a retry on the next request
        throw err;
      });
  }
  return connecting;
}

/** Native driver Db used by the Better Auth adapter (same database as Mongoose). */
export async function getNativeDb() {
  if (!nativeClientPromise) {
    nativeClientPromise = new MongoClient(env.MONGODB_URI).connect().catch((err) => {
      nativeClientPromise = undefined;
      throw err;
    });
  }
  return (await nativeClientPromise).db(env.DB_NAME);
}
