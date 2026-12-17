import mongoose from 'mongoose';
import { MongoClient } from 'mongodb';
import { env } from './env.js';

let nativeClient;

export async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  await mongoose.connect(env.MONGODB_URI, { dbName: env.DB_NAME });
  console.log(`[db] Connected to MongoDB (${env.DB_NAME})`);
  return mongoose.connection;
}

/** Native driver Db used by the Better Auth adapter (same database as Mongoose). */
export async function getNativeDb() {
  if (!nativeClient) {
    nativeClient = new MongoClient(env.MONGODB_URI);
    await nativeClient.connect();
  }
  return nativeClient.db(env.DB_NAME);
}
