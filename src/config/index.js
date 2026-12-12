/**
 * Central application configuration.
 * Environment-specific addresses live in the repository-root .env file.
 */
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function positiveInteger(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid ${name}: expected a positive integer`);
  }
  return value;
}

const nlpHost = process.env.NLP_HOST || '127.0.0.1';
const nlpPort = positiveInteger('NLP_PORT', 8000);
const nlpProtocol = process.env.NLP_PROTOCOL || 'http';
const corsOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

module.exports = Object.freeze({
  server: Object.freeze({
    host: process.env.HOST || '0.0.0.0',
    port: positiveInteger('PORT', 3000),
    requestTimeoutMs: positiveInteger('REQUEST_TIMEOUT_MS', 30000)
  }),
  cors: Object.freeze({ origins: Object.freeze(corsOrigins) }),
  rateLimit: Object.freeze({
    windowMs: positiveInteger('RATE_LIMIT_WINDOW_MS', 60000),
    maxRequests: positiveInteger('RATE_LIMIT_MAX', 120)
  }),
  scraper: Object.freeze({
    enabled: (process.env.ENABLE_SCRAPER || 'true').toLowerCase() === 'true'
  }),
  nlp: Object.freeze({
    host: nlpHost,
    port: nlpPort,
    protocol: nlpProtocol,
    serviceUrl: process.env.NLP_SERVICE_URL ||
      `${nlpProtocol}://${nlpHost}:${nlpPort}/analyze_batch`,
    apiKey: process.env.NLP_API_KEY || ''
  })
});
