/**
 * Fetches live public-board quotes from the current DSE JSON API.
 * Circuit-breaker limits remain a separate legacy source and are not fetched
 * here because the old endpoint has been returning access/retirement errors.
 * A failed/empty response throws so callers cannot overwrite a good cache.
 */
const axios = require('axios');
const { dse } = require('../config/scrapingSources');

const DSE_TIMEOUT_MS = Number(process.env.DSE_HTTP_TIMEOUT_MS || 15000);

async function scrapeLive() {
  const response = await axios.get(dse.currentApi.livePrices, {
    timeout: DSE_TIMEOUT_MS,
    headers: { Accept: 'application/json' }
  });

  const payload = response.data;
  if (!payload || !Array.isArray(payload.cols) || !Array.isArray(payload.rows)) {
    throw new Error('Current DSE live API returned an unexpected response shape');
  }

  const stocks = [];
  for (const values of payload.rows) {
    if (!Array.isArray(values)) continue;
    const row = Object.fromEntries(payload.cols.map((key, index) => [key, values[index]]));
    if (row.board !== 'PUBLIC') continue;

    const code = String(row.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,20}$/.test(code)) continue;

    const numeric = (value) => {
      if (value === null || value === undefined || value === '' || value === '-') return null;
      const parsed = Number(String(value).replace(/,/g, ''));
      return Number.isFinite(parsed) ? parsed : null;
    };

    const ltp = numeric(row.ltp);
    const ycp = numeric(row.ycp);
    stocks.push({
      code,
      ltp,
      high: numeric(row.high),
      low: numeric(row.low),
      close: numeric(row.close),
      ycp,
      change: ltp !== null && ycp !== null ? Number((ltp - ycp).toFixed(2)) : null,
      trade: numeric(row.trades),
      value_mn: numeric(row.value),
      volume: numeric(row.volume),
      lowerLimit: null,
      upperLimit: null,
      breakerPercent: null,
      refFloor: null
    });
  }

  if (stocks.length < Number(process.env.MIN_LIVE_STOCKS || 20)) {
    throw new Error(`Live scrape incomplete: only ${stocks.length} valid public-board instruments parsed`);
  }

  return [{ stocks }];
}

module.exports = scrapeLive;
