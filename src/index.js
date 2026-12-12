/**
 * DSEBD API server.
 * Run one scraper-enabled instance only; set ENABLE_SCRAPER=false on API replicas.
 */
require('dotenv').config();
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const path = require('path');

// Start the scheduler only when this instance is designated as the worker.
if (process.env.ENABLE_SCRAPER !== 'false') require('../autoScraper');

const app = express();
const port = Number(process.env.PORT || 3000);
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean)
);

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);

// Basic security headers without requiring another runtime dependency.
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cache-Control': 'no-store'
  });
  next();
});

// Explicit CORS allowlist. Same-origin requests do not require CORS headers.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, X-Request-Id');
  } else if (origin && allowedOrigins.size > 0) {
    return res.status(403).json({ error: 'Origin not allowed' });
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '100kb', strict: true }));
app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] && /^[\w-]{1,80}$/.test(req.headers['x-request-id'])
    ? req.headers['x-request-id'] : crypto.randomUUID();
  res.set('X-Request-Id', req.requestId);
  next();
});

// Small in-process limiter. Use a shared store (e.g. Redis) when horizontally scaling.
const buckets = new Map();
const WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);
const MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX || 120);
app.use((req, res, next) => {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.startedAt >= WINDOW_MS) {
    bucket = { startedAt: now, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  res.set('X-RateLimit-Limit', String(MAX_REQUESTS));
  res.set('X-RateLimit-Remaining', String(Math.max(0, MAX_REQUESTS - bucket.count)));
  if (bucket.count > MAX_REQUESTS) {
    res.set('Retry-After', String(Math.ceil((WINDOW_MS - (now - bucket.startedAt)) / 1000)));
    return res.status(429).json({ error: 'Too many requests. Please retry later.' });
  }
  // Periodically remove expired keys to keep memory bounded.
  if (buckets.size > 10000) {
    for (const [ip, item] of buckets) if (now - item.startedAt >= WINDOW_MS) buckets.delete(ip);
  }
  next();
});

app.use('/', require('./routes'));
app.use(express.static(path.join(__dirname)));
app.use((err, req, res, _next) => {
  console.error(`[request:${req.requestId || 'unknown'}]`, err);
  if (res.headersSent) return;
  const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
  res.status(status).json({ error: status === 500 ? 'Internal server error' : 'Invalid request' });
});

const server = http.createServer(app);
server.requestTimeout = Number(process.env.REQUEST_TIMEOUT_MS || 30000);
server.headersTimeout = 35000;
server.keepAliveTimeout = 5000;

server.listen(port, () => {
  console.log(`DSEBD API listening on port ${port}`);
});

function shutdown(signal) {
  console.log(`${signal} received; shutting down HTTP server`);
  server.close(() => {
    const { closeDB } = require('./db');
    closeDB().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
