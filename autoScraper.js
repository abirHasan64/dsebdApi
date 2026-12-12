const axios = require('axios');
const { dse } = require('./src/config/scrapingSources');
const cron = require('node-cron');
const scrapeLive = require('./src/scrapers/scrapeLive');
const scrapeDSE30 = require('./src/scrapers/scrapeDSE30');
const scrapeTop20 = require('./src/scrapers/scrapeTop20');
const scrapeIndicesFromHomepage = require('./src/scrapers/scrapeIndicesFromHomepage');
const getStockInfo = require('./src/scrapers/getStockInfo');
const { scrapeArchiveFromWeb } = require('./src/archiveFetcher');
const { connectDB } = require('./src/db');
const scrapeNews = require('./src/scrapers/scrapeNews');

const running = new Set();
const MIN_COUNTS = { live: Number(process.env.MIN_LIVE_STOCKS || 20), dse30: 10, top20: 5, indices: 1 };

async function saveCache(type, data) {
  const minimum = MIN_COUNTS[type] || 1;
  const validRows = Array.isArray(data)
    ? data.filter(row => type === 'indices' || (row && typeof row.code === 'string' && /^[A-Z0-9.-]{1,20}$/.test(row.code)))
    : data;
  const count = Array.isArray(validRows) ? validRows.length : (validRows && Object.keys(validRows).length ? 1 : 0);
  if (!data || count < minimum) throw new Error(`${type} snapshot rejected: ${count} valid records (minimum ${minimum})`);
  if (Array.isArray(data) && validRows.length !== data.length) {
    throw new Error(`${type} snapshot rejected: invalid instrument rows detected`);
  }

  const db = await connectDB();
  const now = new Date();
  await db.collection(`${type}_cache`).updateOne(
    { type },
    { $set: { type, data, timestamp: now, lastSuccessfulUpdate: now, status: 'healthy', recordCount: count },
      $setOnInsert: { createdAt: now } },
    { upsert: true }
  );
  console.log(`[${type}] Cache updated with ${count} records`);
}

async function recordFailure(type, error) {
  try {
    const db = await connectDB();
    const cacheJobs = new Set(['live', 'dse30', 'top20', 'indices']);
    const collection = cacheJobs.has(type) ? `${type}_cache` : 'scraper_status';
    const filter = cacheJobs.has(type) ? { type } : { job: type };
    await db.collection(collection).updateOne(
      filter,
      { $set: { ...filter, lastAttemptedUpdate: new Date(), lastErrorAt: new Date(),
        lastError: String(error.message || error).slice(0, 500), status: 'stale' } },
      { upsert: true }
    );
  } catch (dbError) {
    console.error(`[${type}] Could not record scrape failure:`, dbError.message);
  }
}

async function runJob(name, task) {
  if (running.has(name)) {
    console.log(`[${name}] Previous run still active; skipping overlap`);
    return;
  }
  running.add(name);
  try {
    await task();
  } catch (error) {
    console.error(`[${name}] Job failed:`, error.message);
    await recordFailure(name, error);
  } finally {
    running.delete(name);
  }
}

async function scrapeAndSaveAll() {
  await runJob('live', async () => {
    const result = await scrapeLive();
    const stocks = result?.[0]?.stocks;
    if (!Array.isArray(stocks)) throw new Error('Unexpected live scraper response');
    await saveCache('live', stocks);
  });

  await Promise.all([
    runJob('dse30', async () => saveCache('dse30', await scrapeDSE30())),
    runJob('top20', async () => saveCache('top20', await scrapeTop20()))
  ]);
}

async function scrapeAndSaveIndices() {
  await runJob('indices', async () => {
    const response = await axios.get(dse.homepage, { timeout: 15000 });
    const indices = await scrapeIndicesFromHomepage(response.data);
    await saveCache('indices', indices);
  });
}

// Refresh fundamentals separately from high-frequency quote scraping.
// A bounded worker pool avoids one HTTP request per symbol running at once.
async function refreshFundamentals() {
  await runJob('fundamentals', async () => {
    const db = await connectDB();
    const cache = await db.collection('live_cache').findOne({ type: 'live' });
    const stocks = cache?.data || [];
    if (!stocks.length) throw new Error('No live symbols available for fundamentals refresh');

    const collection = db.collection('fundamentals_cache');
    const concurrency = Math.max(1, Math.min(8, Number(process.env.FUNDAMENTALS_CONCURRENCY || 4)));
    let cursor = 0;
    let successCount = 0;
    const worker = async () => {
      while (cursor < stocks.length) {
        const stock = stocks[cursor++];
        try {
          const info = await getStockInfo(stock.code);
          if (!info || !Object.keys(info).length) continue;
          successCount += 1;
          const fetchedAt = new Date();
          await collection.updateOne(
            { code: stock.code },
            { $set: { code: stock.code, ...info, fetchedAt, source: 'DSE company profile' } },
            { upsert: true }
          );
        } catch (error) {
          console.warn(`[fundamentals] ${stock.code} failed: ${error.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (successCount === 0) throw new Error('Fundamentals refresh produced no valid company records');

    console.log(`[fundamentals] Refreshed ${successCount}/${stocks.length} company profiles`);
  });
}

function getDhakaScrapeDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const date = new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)));
  if (Number(values.hour) < 16) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

async function archiveDaily() {
  await runJob('archive', async () => {
    const date = getDhakaScrapeDate();
    const data = await scrapeArchiveFromWeb(date, date);
    if (!Array.isArray(data) || data.length < 20) {
      throw new Error(`Archive snapshot incomplete for ${date}: ${data?.length || 0} rows`);
    }
    const db = await connectDB();
    const operations = data.map(doc => ({
      updateOne: { filter: { date: doc.date, code: doc.code }, update: { $set: doc }, upsert: true }
    }));
    await db.collection('history').bulkWrite(operations, { ordered: false });
    await db.collection('archive_scraping_status').updateOne(
      { date }, { $set: { date, status: 'complete', recordCount: data.length, completedAt: new Date() } }, { upsert: true }
    );
  });
}

async function scrapeAndSaveNews() {
  await runJob('news', async () => {
    const result = await scrapeNews();
    console.log('[news] Scrape run finished', result || '');
  });
}

// One worker process should own this scheduler. Set ENABLE_SCRAPER=false on API-only replicas.
if (process.env.ENABLE_SCRAPER !== 'false') {
  setTimeout(() => {
    scrapeAndSaveAll();
    scrapeAndSaveIndices();
  }, 1000);
  cron.schedule('* * * * *', scrapeAndSaveAll);
  cron.schedule('*/5 * * * *', scrapeAndSaveIndices);
  cron.schedule('15 17 * * *', refreshFundamentals, { timezone: 'Asia/Dhaka' });
  cron.schedule('0 18 * * *', archiveDaily, { timezone: 'Asia/Dhaka' });
  cron.schedule('0 * * * *', scrapeAndSaveNews);
}

module.exports = { scrapeAndSaveAll, scrapeAndSaveIndices, refreshFundamentals, archiveDaily, saveCache };
