/**
 * News scraper with NLP sentiment analysis
 * 
 * Workflow:
 * 1. Scrapes news articles from 13 financial sources
 * 2. Sends article titles to Python NLP service for analysis
 * 3. Checks relevance to DSE stocks and sentiment
 * 4. Stores matched articles in MongoDB with sentiment scores
 * 
 * Requires Python NLP service running on http://localhost:8000
 */

const axios = require("axios");
const cheerio = require("cheerio");
const { connectDB } = require("../db");

const NLP_SERVICE_URL = process.env.NLP_SERVICE_URL || "http://127.0.0.1:8000/analyze_batch";
const NLP_API_KEY = process.env.NLP_API_KEY;

// List of news sources to scrape
const sources = [
  {
    name: "DailyStarEconomy",
    url: "https://www.thedailystar.net/business/economy",
  },
  {
    name: "DailyStarBanking",
    url: "https://www.thedailystar.net/business/banking",
  },
  {
    name: "DailyStarTelecom",
    url: "https://www.thedailystar.net/business/telecom",
  },
  {
    name: "BusinessStandardStocks",
    url: "https://www.tbsnews.net/economy/stocks",
  },
  {
    name: "BusinessStandardIndustry",
    url: "https://www.tbsnews.net/economy/industry",
  },
  { name: "ProthomAloBusiness", url: "https://en.prothomalo.com/business" },
  {
    name: "NewAgeStocks",
    url: "https://www.newagebd.net/articlelist/92/stocks",
  },
  {
    name: "NewAgeBanking",
    url: "https://www.newagebd.net/articlelist/90/banking",
  },
  {
    name: "DhakaTribuneStock",
    url: "https://www.dhakatribune.com/business/stock",
  },
  {
    name: "DhakaTribuneBank",
    url: "https://www.dhakatribune.com/business/banks",
  },
  {
    name: "FinancialExpressStock",
    url: "https://thefinancialexpress.com.bd/page/stock/bangladesh",
  },
  {
    name: "FinancialExpressTrade",
    url: "https://thefinancialexpress.com.bd/trade",
  },
  {
    name: "FinancialExpressEconomy",
    url: "https://thefinancialexpress.com.bd/page/economy/bangladesh",
  },
];

/**
 * Normalizes text by removing special characters and extra spaces
 */
function normalizeText(text) {
  return (text || "")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves relative URLs to absolute URLs
 */
function resolveUrl(base, relative) {
  try {
    return new URL(relative, base).href;
  } catch {
    return relative;
  }
}

/**
 * Generates search aliases for a stock company name
 * Creates variations to match articles (e.g., full name, abbreviations)
 */
function generateAliases(companyName, code) {
  const aliases = new Set();
  if (!companyName) return [];
  const cleaned = companyName.replace(/\b(LTD\.?|LIMITED|PLC)\b/i, "").trim();
  aliases.add(cleaned.toUpperCase());
  aliases.add(code.toUpperCase()); // always include the stock code
  const words = cleaned.split(" ").filter((w) => w.length > 1);
  if (words.length > 1) aliases.add(words.slice(0, 2).join(" ").toUpperCase());
  if (words.length > 2) aliases.add(words.slice(0, 3).join(" ").toUpperCase());
  return Array.from(aliases);
}

/**
 * Loads stock data from cache to use for news matching
 */
async function loadStockData() {
  const db = await connectDB();
  const [cache, fundamentals] = await Promise.all([
    db.collection("live_cache").findOne({ type: "live" }),
    db.collection("fundamentals_cache").find({}).toArray()
  ]);
  if (!cache || !cache.data) return {};
  const fundamentalsByCode = new Map(fundamentals.map(item => [item.code, item]));
  const stockMap = {};
  cache.data.forEach((stock) => {
    const info = fundamentalsByCode.get(stock.code);
    const companyName = stock.companyName || info?.companyName;
    if (!stock.code || !companyName) return;
    const code = stock.code.toUpperCase();
    stockMap[code] = {
      code,
      companyName,
      aliases: generateAliases(companyName, code),
    };
  });
  console.log(
    `[stocks] Loaded ${Object.keys(stockMap).length} companies from live_cache`

  );
  return stockMap;
}

async function scrapeSourceArticles(source) {
  try {
    const res = await axios.get(source.url, { timeout: 15000, maxContentLength: 5 * 1024 * 1024 });
    const $ = cheerio.load(res.data);
    const selectors = [
      "article h2 a",
      "article h3 a",
      ".story__title a",
      ".title a",
      ".headline a",
      ".listing-block__title a",
      ".post-title a",
      ".story__title a",
      ".story__headline a",
      "div.card-section h2.card-title a",
      "div.card-section h3.card-title a",
      "div.card-with-image-zoom h3.headline-title a",
      "div.card-body h2.card-title a",
      "div.card-body h3.card-title a",
      "div.tag_tittle_holder h2.title a",
    ];

    const articles = [];
    const seenLinks = new Set();
    for (const sel of selectors) {
      $(sel).each((_, el) => {
        let title = $(el).text().trim().replace(/\s+/g, " ");
        let link = $(el).attr("href");
        if (!title || !link || title.length < 8) return;
        if (/email-protection|show more/i.test(title)) return;
        link = resolveUrl(source.url, link);
        if (seenLinks.has(link)) return;
        seenLinks.add(link);
        articles.push({ title, link, source: source.name });
      });
    }
    return articles;
  } catch (e) {
    console.warn(`[scraper] failed ${source.name}: ${e.message}`);
    return [];
  }
}

async function analyzeBatch(articleTitle, stockCandidates) {
  try {
    const payload = { text: articleTitle, candidates: stockCandidates };
    const res = await axios.post(NLP_SERVICE_URL, payload, {
      timeout: 30000,
      headers: NLP_API_KEY ? { "X-API-Key": NLP_API_KEY } : {}
    });
    return res.data;
  } catch (err) {
    console.error("NLP batch error:", err.message);
    return [];
  }
}

async function scrapeNews() {
  const stockMap = await loadStockData();
  if (!Object.keys(stockMap).length) return;

  const db = await connectDB();
  const newsCol = db.collection("news_archive");
  const stockCandidates = Object.values(stockMap).map((s) => ({
    code: s.code,
    aliases: s.aliases,
  }));

  let processed = 0,
    totalMatches = 0;
  const seen = new Set();

  for (const src of sources) {
    console.log(`[news] scraping ${src.name}`);
    const articles = await scrapeSourceArticles(src);
    for (const art of articles) {
      processed++;
      const key = `${art.title}::${art.link}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const analysisResults = await analyzeBatch(art.title, stockCandidates);
      const relevantStocks = analysisResults.filter((r) => r.relevant);
      if (!relevantStocks.length) continue;

      try {
        await newsCol.updateOne(
          { link: art.link },
          {
            $set: {
              title: art.title,
              link: art.link,
              source: art.source,
              stockCodes: relevantStocks.map((r) => r.code),
              relevanceScores: relevantStocks.map((r) => r.relevance_score),
              // Sentiment belongs to a company/article pair, not the whole article.
              sentimentByStock: Object.fromEntries(relevantStocks.map((r) => [r.code, {
                label: r.sentiment_label,
                score: r.sentiment_score
              }])),
              sentimentLabel: relevantStocks[0].sentiment_label,
              sentimentScore: relevantStocks[0].sentiment_score,
              publishedAt: null, // Source publication time is not currently parsed.
              scrapedAt: new Date(),
            },
          },
          { upsert: true }
        );
        totalMatches += relevantStocks.length;
        console.log(
          `[news] matched: "${art.title.substring(
            0,
            80
          )}..." -> ${relevantStocks.map((r) => r.code).join(", ")}`
        );
      } catch (e) {
        console.warn(`[news] db save failed: ${e.message}`);
      }
    }
  }

  console.log(
    `[news] done. Processed ${processed} articles, total matched company occurrences: ${totalMatches}`
  );
}

module.exports = scrapeNews;
