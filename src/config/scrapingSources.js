/**
 * Central registry for every external page/API endpoint used by scrapers.
 *
 * Update source URLs here instead of editing individual scraper modules.
 * Keep these as public, authorized data sources; do not use this registry to
 * work around access controls or site restrictions.
 */
const DSE_BASE_URL = 'https://www.dsebd.org';

const dse = Object.freeze({
  homepage: DSE_BASE_URL,
  liveQuotes: `${DSE_BASE_URL}/latest_share_price_scroll_l.php`,
  circuitBreaker: `${DSE_BASE_URL}/cbul.php`,
  dse30: `${DSE_BASE_URL}/dse30_share.php`,
  // Retired legacy endpoint. Replace this value when a valid source is identified.
  top20: `${DSE_BASE_URL}/top_20_share.php`,
  companyProfile: (code) => `${DSE_BASE_URL}/displayCompany.php?name=${encodeURIComponent(code)}`,
  archive: (startDate, endDate) =>
    `${DSE_BASE_URL}/day_end_archive.php?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}&inst=All%20Instrument&archive=data`,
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

module.exports = { dse, news };
