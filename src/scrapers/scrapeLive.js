/**
 * Fetches the DSE live quote table and circuit-breaker limits.
 * Fundamentals are intentionally fetched by a separate, slower job.
 * A failed/empty scrape throws so callers cannot overwrite a good cache.
 */
const axios = require('axios');
const cheerio = require('cheerio');
const parseCBUL = require('./parseCBUL');

const DSE_TIMEOUT_MS = Number(process.env.DSE_HTTP_TIMEOUT_MS || 15000);

async function scrapeLive() {
  const client = axios.create({
    timeout: DSE_TIMEOUT_MS,
    headers: { 'User-Agent': 'DSEBD-DataClient/1.0 (+https://github.com/abirHasan64/dsebdApi)' }
  });

  const [dsexResp, cbulResp] = await Promise.all([
    client.get('https://www.dsebd.org/latest_share_price_scroll_l.php'),
    client.get('https://www.dsebd.org/cbul.php')
  ]);

  const $ = cheerio.load(dsexResp.data);
  const stocks = [];
  $('table.table-bordered tbody tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 11) return;

    const code = $(tds[1]).text().trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,20}$/.test(code)) return;

    const number = (index) => {
      const raw = $(tds[index]).text().replace(/,/g, '').trim();
      if (!raw || raw === '-') return null;
      const value = Number(raw);
      return Number.isFinite(value) ? value : null;
    };

    stocks.push({
      code,
      ltp: number(2),
      high: number(3),
      low: number(4),
      close: number(5),
      ycp: number(6),
      change: number(7),
      trade: number(8),
      value_mn: number(9),
      volume: number(10),
      lowerLimit: null,
      upperLimit: null,
      breakerPercent: null,
      refFloor: null
    });
  });

  // A non-empty response is not necessarily a valid market snapshot.
  if (stocks.length < Number(process.env.MIN_LIVE_STOCKS || 20)) {
    throw new Error(`Live scrape incomplete: only ${stocks.length} valid instruments parsed`);
  }

  const cbulMap = parseCBUL(cbulResp.data);
  for (const stock of stocks) {
    if (cbulMap[stock.code]) Object.assign(stock, cbulMap[stock.code]);
  }

  return [{ stocks }];
}

module.exports = scrapeLive;
