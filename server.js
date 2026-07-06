const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || "0.0.0.0";
const BINANCE_BASE = "https://fapi.binance.com";
const PUBLIC_DIR = __dirname;
const PERIODS = new Set(["5m", "15m", "30m", "1h", "2h", "4h", "1d"]);
const FALLBACK_LEADERBOARD_SYMBOLS = [
  "BTCUSDT",
  "ETHUSDT",
  "SOLUSDT",
  "BNBUSDT",
  "XRPUSDT",
  "DOGEUSDT",
  "ADAUSDT",
  "LINKUSDT",
  "AVAXUSDT",
  "SUIUSDT",
  "LTCUSDT",
  "BCHUSDT",
  "NEARUSDT",
  "APTUSDT",
  "WLDUSDT",
  "TRXUSDT",
];
const SYMBOL_CACHE_MS = 10 * 60 * 1000;
const LEADERBOARD_CACHE_MS = 60 * 1000;
const LEADERBOARD_CONCURRENCY = 20;
let symbolCache = { expiresAt: 0, symbols: [] };
const leaderboardCache = new Map();
const leaderboardInFlight = new Map();
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function validateMarketParams(searchParams) {
  const symbol = String(searchParams.get("symbol") || "BTCUSDT").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const period = String(searchParams.get("period") || "5m");
  const rawLimit = Number(searchParams.get("limit") || 96);
  const limit = Number.isFinite(rawLimit) ? Math.max(2, Math.min(500, rawLimit)) : 96;

  if (!symbol || symbol.length > 24) {
    throw new Error("交易對格式不正確。");
  }

  if (!PERIODS.has(period)) {
    throw new Error("比較週期不支援。");
  }

  return { symbol, period, limit };
}

function validatePeriod(searchParams) {
  const period = String(searchParams.get("period") || "5m");
  if (!PERIODS.has(period)) {
    throw new Error("比較週期不支援。");
  }
  return period;
}

function pctChange(current, previous) {
  if (!previous) return 0;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function buildLeaderboardItem(symbol, rows) {
  if (!Array.isArray(rows) || rows.length < 2) {
    throw new Error(`${symbol} OI 資料不足。`);
  }

  const previous = rows.at(-2);
  const current = rows.at(-1);
  const previousOi = Number(previous.sumOpenInterest);
  const currentOi = Number(current.sumOpenInterest);
  const previousOiValue = Number(previous.sumOpenInterestValue);
  const currentOiValue = Number(current.sumOpenInterestValue);
  const timestamp = Number(current.timestamp);

  if (!Number.isFinite(previousOi) || !Number.isFinite(currentOi) || !Number.isFinite(previousOiValue) || !Number.isFinite(currentOiValue)) {
    throw new Error(`${symbol} OI 格式不正確。`);
  }

  return {
    symbol,
    currentOi,
    previousOi,
    currentOiValue,
    previousOiValue,
    delta: currentOiValue - previousOiValue,
    deltaPct: pctChange(currentOiValue, previousOiValue),
    timestamp,
  };
}

async function mapWithLimit(items, limit, worker) {
  const results = [];
  let nextIndex = 0;

  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: "fulfilled", value: await worker(items[index]) };
      } catch (error) {
        results[index] = { status: "rejected", reason: error.message };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function binanceJson(endpoint, params) {
  const url = new URL(endpoint, BINANCE_BASE);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));

  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      "user-agent": "oi-flow-board/1.0",
    },
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(text || `Binance HTTP ${response.status}`);
  }

  return JSON.parse(text);
}

async function getUsdtPerpetualSymbols() {
  if (symbolCache.expiresAt > Date.now() && symbolCache.symbols.length) {
    return symbolCache.symbols;
  }

  const info = await binanceJson("/fapi/v1/exchangeInfo", {});
  const symbols = (info.symbols || [])
    .filter((item) => item.status === "TRADING" && item.contractType === "PERPETUAL" && item.quoteAsset === "USDT")
    .map((item) => item.symbol)
    .sort();

  symbolCache = {
    expiresAt: Date.now() + SYMBOL_CACHE_MS,
    symbols: symbols.length ? symbols : FALLBACK_LEADERBOARD_SYMBOLS,
  };
  return symbolCache.symbols;
}

async function handleMarket(req, res, requestUrl) {
  try {
    const { symbol, period, limit } = validateMarketParams(requestUrl.searchParams);
    const [klines, openInterest] = await Promise.all([
      binanceJson("/fapi/v1/klines", { symbol, interval: period, limit }),
      binanceJson("/futures/data/openInterestHist", { symbol, period, limit }),
    ]);

    sendJson(res, 200, {
      source: "binance-usdm-futures",
      symbol,
      period,
      generatedAt: Date.now(),
      endpoints: {
        klines: "/fapi/v1/klines",
        openInterest: "/futures/data/openInterestHist",
      },
      klines,
      openInterest,
    });
  } catch (error) {
    sendJson(res, 502, {
      error: "BINANCE_API_ERROR",
      message: error.message,
    });
  }
}

async function handleLeaderboard(req, res, requestUrl) {
  try {
    const period = validatePeriod(requestUrl.searchParams);
    const cached = leaderboardCache.get(period);

    if (cached && cached.expiresAt > Date.now()) {
      sendJson(res, 200, cached.payload);
      return;
    }

    if (!leaderboardInFlight.has(period)) {
      leaderboardInFlight.set(
        period,
        (async () => {
          const symbols = await getUsdtPerpetualSymbols();
          const settled = await mapWithLimit(
            symbols,
            LEADERBOARD_CONCURRENCY,
            async (symbol) => {
              const rows = await binanceJson("/futures/data/openInterestHist", { symbol, period, limit: 2 });
              return buildLeaderboardItem(symbol, rows);
            },
          );
          const items = settled.filter((result) => result.status === "fulfilled").map((result) => result.value);

          return {
            source: "binance-usdm-futures",
            period,
            generatedAt: Date.now(),
            symbols,
            items,
          };
        })(),
      );
    }

    const payload = await leaderboardInFlight.get(period);
    leaderboardInFlight.delete(period);
    leaderboardCache.set(period, { expiresAt: Date.now() + LEADERBOARD_CACHE_MS, payload });
    sendJson(res, 200, payload);
  } catch (error) {
    const period = requestUrl.searchParams.get("period") || "5m";
    leaderboardInFlight.delete(period);
    sendJson(res, 502, {
      error: "BINANCE_LEADERBOARD_ERROR",
      message: error.message,
    });
  }
}

function serveStatic(req, res, requestUrl) {
  const pathname = requestUrl.pathname === "/" ? "/index.html" : decodeURIComponent(requestUrl.pathname);
  const targetPath = path.resolve(PUBLIC_DIR, `.${pathname}`);

  if (targetPath !== PUBLIC_DIR && !targetPath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(targetPath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(targetPath);
    res.writeHead(200, {
      "content-type": CONTENT_TYPES[ext] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);

  if (requestUrl.pathname === "/healthz") {
    sendJson(res, 200, {
      ok: true,
      service: "oi-flow-board",
      generatedAt: Date.now(),
    });
    return;
  }

  if (requestUrl.pathname === "/api/market") {
    handleMarket(req, res, requestUrl);
    return;
  }

  if (requestUrl.pathname === "/api/leaderboard") {
    handleLeaderboard(req, res, requestUrl);
    return;
  }

  serveStatic(req, res, requestUrl);
});

server.listen(PORT, HOST, () => {
  const displayHost = HOST === "0.0.0.0" ? "127.0.0.1" : HOST;
  console.log(`OI Flow Board is running at http://${displayHost}:${PORT}`);
});
