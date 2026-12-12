const express = require('express');
const path = require('path');
const { connectDB } = require('./db');

const router = express.Router();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = Number(process.env.MAX_ARCHIVE_RANGE_DAYS || 90);
const MAX_PAGE_SIZE = 500;

function validDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function getRangeDays(start, end) {
  return (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
}

function parsePagination(query) {
  const page = Number.parseInt(query.page || '1', 10);
  const limit = Number.parseInt(query.limit || '100', 10);
  if (!Number.isInteger(page) || page < 1 || page > 1000 || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    return null;
  }
  return { page, limit, skip: (page - 1) * limit };
}

function formatToDhakaTime(date) {
  return new Date(date).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', hour12: false }).replace(',', '');
}

function sendError(res, error, context) {
  console.error(`[${context}]`, error);
  res.status(500).json({ error: 'Internal server error' });
}

async function getCache(res, collectionName, type, label) {
  const db = await connectDB();
  const cache = await db.collection(collectionName).findOne({ type });
  if (!cache) return res.status(404).json({ error: `No ${label} data found` });
  return res.json({
    lastUpdated: cache.timestamp ? formatToDhakaTime(cache.timestamp) : null,
    status: cache.status || 'unknown',
    data: cache.data
  });
}

router.get('/live/indices', async (_req, res) => {
  try { return await getCache(res, 'indices_cache', 'indices', 'indices'); }
  catch (error) { return sendError(res, error, 'live/indices'); }
});

router.get('/live', async (_req, res) => {
  try { return await getCache(res, 'live_cache', 'live', 'live'); }
  catch (error) { return sendError(res, error, 'live'); }
});

// Serve a single instrument from the latest cache; never trigger a market-wide scrape here.
router.get('/live/:code', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,20}$/.test(code)) return res.status(400).json({ error: 'Invalid stock code' });
  try {
    const db = await connectDB();
    const cache = await db.collection('live_cache').findOne({ type: 'live' });
    const stock = cache?.data?.find(item => item.code === code);
    if (!stock) return res.status(404).json({ error: `Stock '${code}' not found in latest cache` });
    res.set('X-Data-Updated-At', cache.timestamp ? new Date(cache.timestamp).toISOString() : '');
    return res.json(stock);
  } catch (error) { return sendError(res, error, 'live/:code'); }
});

router.get('/dse30', async (_req, res) => {
  try { return await getCache(res, 'dse30_cache', 'dse30', 'DSE30'); }
  catch (error) { return sendError(res, error, 'dse30'); }
});

router.get('/top20', async (_req, res) => {
  try { return await getCache(res, 'top20_cache', 'top20', 'Top 20'); }
  catch (error) { return sendError(res, error, 'top20'); }
});

// Archive reads are cache-only. Backfills belong in a controlled worker, not public GET requests.
router.get('/archive', async (req, res) => {
  const { startDate, endDate } = req.query;
  if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
    return res.status(400).json({ error: 'Valid startDate and endDate (YYYY-MM-DD) are required' });
  }
  if (getRangeDays(startDate, endDate) > MAX_RANGE_DAYS) {
    return res.status(400).json({ error: `Date range cannot exceed ${MAX_RANGE_DAYS} days` });
  }
  const pagination = parsePagination(req.query);
  if (!pagination) return res.status(400).json({ error: `page must be >= 1 and limit must be 1-${MAX_PAGE_SIZE}` });

  try {
    const db = await connectDB();
    const filter = { date: { $gte: startDate, $lte: endDate } };
    const col = db.collection('history');
    const [data, total] = await Promise.all([
      col.find(filter).sort({ date: 1, code: 1 }).skip(pagination.skip).limit(pagination.limit).toArray(),
      col.countDocuments(filter)
    ]);
    res.set('X-Total-Count', String(total));
    res.set('X-Page', String(pagination.page));
    res.set('X-Page-Size', String(pagination.limit));
    return res.json(data);
  } catch (error) { return sendError(res, error, 'archive'); }
});

router.get('/archive/latest', async (_req, res) => {
  try {
    const db = await connectDB();
    const col = db.collection('history');
    const latest = await col.findOne({}, { sort: { date: -1 }, projection: { date: 1 } });
    if (!latest) return res.status(404).json({ message: 'No data found in history collection.' });
    const data = await col.find({ date: latest.date }).sort({ code: 1 }).limit(1000).toArray();
    res.set('X-Archive-Date', latest.date);
    return res.json(data);
  } catch (error) { return sendError(res, error, 'archive/latest'); }
});

router.get('/archive/:code', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const { startDate, endDate } = req.query;
  if (!/^[A-Z0-9.-]{1,20}$/.test(code)) return res.status(400).json({ error: 'Invalid stock code' });
  if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
    return res.status(400).json({ error: 'Valid startDate and endDate (YYYY-MM-DD) are required' });
  }
  if (getRangeDays(startDate, endDate) > MAX_RANGE_DAYS) {
    return res.status(400).json({ error: `Date range cannot exceed ${MAX_RANGE_DAYS} days` });
  }
  const pagination = parsePagination(req.query);
  if (!pagination) return res.status(400).json({ error: `page must be >= 1 and limit must be 1-${MAX_PAGE_SIZE}` });

  try {
    const db = await connectDB();
    const filter = { code, date: { $gte: startDate, $lte: endDate } };
    const col = db.collection('history');
    const [data, total] = await Promise.all([
      col.find(filter).sort({ date: 1 }).skip(pagination.skip).limit(pagination.limit).toArray(),
      col.countDocuments(filter)
    ]);
    res.set('X-Total-Count', String(total));
    res.set('X-Page', String(pagination.page));
    return res.json(data);
  } catch (error) { return sendError(res, error, 'archive/:code'); }
});

// Fundamentals are refreshed separately from high-frequency quote scraping.
router.get('/fundamentals', async (req, res) => {
  const pagination = parsePagination(req.query);
  if (!pagination) return res.status(400).json({ error: `page must be >= 1 and limit must be 1-${MAX_PAGE_SIZE}` });
  try {
    const db = await connectDB();
    const col = db.collection('fundamentals_cache');
    const [items, total] = await Promise.all([
      col.find({}).sort({ code: 1 }).skip(pagination.skip).limit(pagination.limit).toArray(),
      col.countDocuments({})
    ]);
    return res.json({ totalCompanies: total, page: pagination.page, limit: pagination.limit, items });
  } catch (error) { return sendError(res, error, 'fundamentals'); }
});

router.get('/fundamentals/:code', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,20}$/.test(code)) return res.status(400).json({ error: 'Invalid stock code' });
  try {
    const db = await connectDB();
    const item = await db.collection('fundamentals_cache').findOne({ code });
    if (!item) return res.status(404).json({ error: `No fundamentals found for ${code}` });
    return res.json(item);
  } catch (error) { return sendError(res, error, 'fundamentals/:code'); }
});

// News endpoints only read stored data. Scraping is owned by the scheduled worker.
router.get('/news/all', async (req, res) => {
  const pagination = parsePagination(req.query);
  if (!pagination) return res.status(400).json({ error: `page must be >= 1 and limit must be 1-${MAX_PAGE_SIZE}` });
  try {
    const db = await connectDB();
    const col = db.collection('news_archive');
    const [items, total] = await Promise.all([
      col.find({}).sort({ scrapedAt: -1 }).skip(pagination.skip).limit(pagination.limit).toArray(),
      col.countDocuments({})
    ]);
    return res.json({ totalArticles: total, page: pagination.page, limit: pagination.limit, items });
  } catch (error) { return sendError(res, error, 'news/all'); }
});

router.get('/news/:stockCode', async (req, res) => {
  const code = String(req.params.stockCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,20}$/.test(code)) return res.status(400).json({ error: 'Invalid stock code' });
  const pagination = parsePagination(req.query);
  if (!pagination) return res.status(400).json({ error: `page must be >= 1 and limit must be 1-${MAX_PAGE_SIZE}` });
  try {
    const db = await connectDB();
    const items = await db.collection('news_archive').find({ stockCodes: code })
      .sort({ scrapedAt: -1 }).skip(pagination.skip).limit(pagination.limit).toArray();
    return res.json(items);
  } catch (error) { return sendError(res, error, 'news/:stockCode'); }
});

router.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

module.exports = router;
