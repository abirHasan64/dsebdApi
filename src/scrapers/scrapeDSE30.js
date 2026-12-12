/**
 * Fetches DSE30 constituents and their latest market values from the current
 * DSE JSON API. Empty/invalid responses are rejected by the cache validator.
 */
const axios = require('axios');
const { dse } = require('../config/scrapingSources');

async function scrapeDSE30() {
  const response = await axios.get(dse.currentApi.indexConstituents('DS30'), {
    timeout: Number(process.env.DSE_HTTP_TIMEOUT_MS || 15000),
    headers: { Accept: 'application/json' }
  });

  const rows = response.data?.rows;
  if (!Array.isArray(rows)) {
    throw new Error('Current DSE index-constituents API returned an unexpected response shape');
  }

  const number = (value) => {
    if (value === null || value === undefined || value === '' || value === '-') return null;
    const parsed = Number(String(value).replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  };

  const shares = rows.map((row) => {
    const code = String(row.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,20}$/.test(code)) return null;
    return {
      code,
      ltp: number(row.ltp),
      high: number(row.high),
      low: number(row.low),
      close: number(row.closep),
      ycp: number(row.ycp),
      percent_change: number(row.changePct),
      trade: number(row.trades),
      value_mn: number(row.value),
      volume: number(row.volume)
    };
  }).filter(Boolean);

  if (shares.length < 10) {
    throw new Error(`DSE30 scrape incomplete: only ${shares.length} valid constituents returned`);
  }

  return shares;
}

module.exports = scrapeDSE30;
