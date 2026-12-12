/**
 * MongoDB connection and index initialization.
 * Prefer a complete MONGODB_URI; legacy DB_USER/DB_PASS remain supported.
 */
const { MongoClient } = require('mongodb');
require('dotenv').config();

function buildMongoUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const { DB_USER, DB_PASS } = process.env;
  if (!DB_USER || !DB_PASS) throw new Error('Set MONGODB_URI or both DB_USER and DB_PASS');
  return `mongodb+srv://${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASS)}@dhakastockexchangeapi.thiqdiu.mongodb.net/?retryWrites=true&w=majority&appName=dhakaStockExchangeApi`;
}

const client = new MongoClient(buildMongoUri(), {
  serverSelectionTimeoutMS: Number(process.env.DB_CONNECT_TIMEOUT_MS || 10000),
  maxPoolSize: Number(process.env.DB_MAX_POOL_SIZE || 20),
  minPoolSize: 0
});

let db;
let connecting;

async function connectDB() {
  if (db) return db;
  if (!connecting) {
    connecting = (async () => {
      await client.connect();
      const database = client.db(process.env.DB_NAME || 'dse');
      await Promise.all([
        database.collection('history').createIndex({ date: 1, code: 1 }, { unique: true }),
        database.collection('history').createIndex({ code: 1, date: -1 }),
        // Non-unique during migration: existing archive records may contain duplicates.
        database.collection('news_archive').createIndex({ link: 1 }, { sparse: true }),
        database.collection('news_archive').createIndex({ stockCodes: 1, scrapedAt: -1 }),
        database.collection('fundamentals_cache').createIndex({ code: 1 }, { unique: true })
      ]);
      db = database;
      return db;
    })().catch(error => {
      connecting = null;
      throw error;
    });
  }
  return connecting;
}

async function closeDB() {
  await client.close();
  db = undefined;
  connecting = undefined;
}

module.exports = { connectDB, closeDB };
