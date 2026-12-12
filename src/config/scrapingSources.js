/**
 * Central registry for external DSE and news data sources.
 *
 * Current DSE web application: https://www.dse.com.bd
 * Legacy DSE pages: https://old.dsebd.org
 *
 * Keep current-site JSON API candidates separate from legacy HTML pages.
 * The current API paths are based on the public integration documented by
 * the maintained bdshare client; validate response/schema and access terms
 * in this application before enabling a new scraper against them.
 *
 * Do not use this registry to bypass access controls or rate limits.
 */
const DSE_CURRENT_BASE_URL = 'https://www.dse.com.bd';
const DSE_LEGACY_BASE_URL = 'https://old.dsebd.org';

const currentApi = Object.freeze({
  // Current DSE site's JSON endpoints (candidate integrations; see note above).
  livePrices: `${DSE_CURRENT_BASE_URL}/api/live/prices`,
  market: `${DSE_CURRENT_BASE_URL}/api/live/market`,
  marketDepth: `${DSE_CURRENT_BASE_URL}/api/live/depth`,
  indexConstituents: (indexCode) =>
    `${DSE_CURRENT_BASE_URL}/api/live/index-constituents?code=${encodeURIComponent(indexCode)}`,
  dayEndArchive: `${DSE_CURRENT_BASE_URL}/api/live/data-archive/day-end`,
  dayEndInstruments: `${DSE_CURRENT_BASE_URL}/api/live/data-archive/instruments`,
  recentMarketInfo: `${DSE_CURRENT_BASE_URL}/api/live/recent-market-info`,
  news: `${DSE_CURRENT_BASE_URL}/api/live/news`,
});

const legacy = Object.freeze({
  homepage: DSE_LEGACY_BASE_URL,
  liveQuotes: `${DSE_LEGACY_BASE_URL}/latest_share_price_scroll_l.php`,
  circuitBreaker: `${DSE_LEGACY_BASE_URL}/cbul.php`,
  dse30: `${DSE_LEGACY_BASE_URL}/dse30_share.php`,
  // Retired legacy endpoint. Keep disabled until a working authorized source is verified.
  top20: `${DSE_LEGACY_BASE_URL}/top_20_share.php`,
  companyProfile: (code) =>
    `${DSE_LEGACY_BASE_URL}/displayCompany.php?name=${encodeURIComponent(code)}`,
  archive: (startDate, endDate) =>
    `${DSE_LEGACY_BASE_URL}/day_end_archive.php?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}&inst=All%20Instrument&archive=data`,
});

const dse = Object.freeze({
  currentHomepage: DSE_CURRENT_BASE_URL,
  currentApi,
  legacy,
  // Backward-compatible aliases: existing HTML scrapers continue to use
  // legacy endpoints until their parsers are migrated and verified.
  homepage: legacy.homepage,
  liveQuotes: legacy.liveQuotes,
  circuitBreaker: legacy.circuitBreaker,
  dse30: legacy.dse30,
  top20: legacy.top20,
  companyProfile: legacy.companyProfile,
  archive: legacy.archive,
});

const news = Object.freeze([
  { name: 'DailyStarEconomy', url: 'https://www.thedailystar.net/business/economy' },
  { name: 'DailyStarBanking', url: 'https://www.thedailystar.net/business/banking' },
  { name: 'DailyStarTelecom', url: 'https://www.thedailystar.net/business/telecom' },
  { name: 'BusinessStandardStocks', url: 'https://www.tbsnews.net/economy/stocks' },
  { name: 'BusinessStandardIndustry', url: 'https://www.tbsnews.net/economy/industry' },
  { name: 'ProthomAloBusiness', url: 'https://en.prothomalo.com/business' },
  { name: 'NewAgeStocks', url: 'https://www.newagebd.net/articlelist/92/stocks' },
  { name: 'NewAgeBanking', url: 'https://www.newagebd.net/articlelist/90/banking' },
  { name: 'DhakaTribuneStock', url: 'https://www.dhakatribune.com/business/stock' },
  { name: 'DhakaTribuneBank', url: 'https://www.dhakatribune.com/business/banks' },
  { name: 'FinancialExpressStock', url: 'https://thefinancialexpress.com.bd/page/stock/bangladesh' },
  { name: 'FinancialExpressTrade', url: 'https://thefinancialexpress.com.bd/trade' },
  { name: 'FinancialExpressEconomy', url: 'https://thefinancialexpress.com.bd/page/economy/bangladesh' },
]);

module.exports = {
  dse,
  news,
  DSE_CURRENT_BASE_URL,
  DSE_LEGACY_BASE_URL,
};
