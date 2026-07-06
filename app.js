const PERIODS = {
  "5m": { label: "5 分鐘", ms: 5 * 60 * 1000 },
  "15m": { label: "15 分鐘", ms: 15 * 60 * 1000 },
  "30m": { label: "30 分鐘", ms: 30 * 60 * 1000 },
  "1h": { label: "1 小時", ms: 60 * 60 * 1000 },
  "2h": { label: "2 小時", ms: 2 * 60 * 60 * 1000 },
  "4h": { label: "4 小時", ms: 4 * 60 * 60 * 1000 },
  "1d": { label: "1 天", ms: 24 * 60 * 60 * 1000 },
};

const DIRECT_BASE = "https://fapi.binance.com";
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
const LEADERBOARD_CONCURRENCY = 16;

const state = {
  series: [],
  symbol: "BTCUSDT",
  period: "5m",
  timer: null,
};

const els = {
  controls: document.querySelector("#controls"),
  symbolInput: document.querySelector("#symbolInput"),
  periodSelect: document.querySelector("#periodSelect"),
  limitSelect: document.querySelector("#limitSelect"),
  autoRefresh: document.querySelector("#autoRefresh"),
  refreshButton: document.querySelector("#refreshButton"),
  statusDot: document.querySelector("#statusDot"),
  statusText: document.querySelector("#statusText"),
  lastUpdated: document.querySelector("#lastUpdated"),
  metricGrid: document.querySelector("#metricGrid"),
  rangeLabel: document.querySelector("#rangeLabel"),
  trendChart: document.querySelector("#trendChart"),
  chartWrap: document.querySelector("#chartWrap"),
  chartTooltip: document.querySelector("#chartTooltip"),
  signalStamp: document.querySelector("#signalStamp"),
  signalScore: document.querySelector("#signalScore"),
  signalTitle: document.querySelector("#signalTitle"),
  signalCopy: document.querySelector("#signalCopy"),
  scenarioList: document.querySelector("#scenarioList"),
  historyBody: document.querySelector("#historyBody"),
  tableCaption: document.querySelector("#tableCaption"),
  priceHeader: document.querySelector("#priceHeader"),
  oiHeader: document.querySelector("#oiHeader"),
  volumeHeader: document.querySelector("#volumeHeader"),
  leaderboardCaption: document.querySelector("#leaderboardCaption"),
  oiGainers: document.querySelector("#oiGainers"),
  oiLosers: document.querySelector("#oiLosers"),
};

const scenarios = [
  {
    key: "P↑ OI↑",
    match: ({ price, oi }) => price === "up" && oi === "up",
    title: "價格與 OI 同步增加",
    text: "新部位正在進場，趨勢延續性通常較強；成交量同步增加時，動能更扎實。",
    score: "偏多",
    bias: "up",
  },
  {
    key: "P↑ OI↓",
    match: ({ price, oi }) => price === "up" && oi === "down",
    title: "價格上漲但 OI 減少",
    text: "上漲可能來自空單回補，追價延續力需要看下一根成交量是否跟上。",
    score: "回補",
    bias: "flat",
  },
  {
    key: "P↓ OI↑",
    match: ({ price, oi }) => price === "down" && oi === "up",
    title: "價格下跌但 OI 增加",
    text: "新空單或壓力部位增加，若成交量同步放大，短線賣壓較明顯。",
    score: "偏空",
    bias: "down",
  },
  {
    key: "P↓ OI↓",
    match: ({ price, oi }) => price === "down" && oi === "down",
    title: "價格與 OI 同步減少",
    text: "多單出場或部位撤退較明顯，容易進入整理或等待下一次放量。",
    score: "退場",
    bias: "flat",
  },
];

function normalizeSymbol(value) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function formatNumber(value, decimals = 2) {
  if (!Number.isFinite(value)) return "--";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return value.toLocaleString(undefined, { maximumFractionDigits: decimals });
  if (abs >= 1) return value.toLocaleString(undefined, { maximumFractionDigits: decimals });
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function formatSigned(value, decimals = 2) {
  if (!Number.isFinite(value)) return "--";
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatNumber(value, decimals)}`;
}

function formatPct(value) {
  if (!Number.isFinite(value)) return "--";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function formatTime(timestamp, options = {}) {
  if (!timestamp) return "--";
  return new Intl.DateTimeFormat("zh-TW", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...options,
  }).format(new Date(timestamp));
}

function direction(current, previous) {
  const epsilon = Math.max(Math.abs(previous) * 0.000001, 0.00000001);
  if (current > previous + epsilon) return "up";
  if (current < previous - epsilon) return "down";
  return "flat";
}

function directionLabel(dir) {
  return dir === "up" ? "上漲" : dir === "down" ? "下跌" : "持平";
}

function arrow(dir) {
  return dir === "up" ? "↑" : dir === "down" ? "↓" : "→";
}

function setStatus(kind, message) {
  els.statusDot.className = `status-dot ${kind}`;
  els.statusText.textContent = message;
}

function setLoading(isLoading) {
  els.refreshButton.disabled = isLoading;
  if (isLoading) {
    els.refreshButton.querySelector("svg").style.animation = "spin 0.9s linear infinite";
  } else {
    els.refreshButton.querySelector("svg").style.animation = "";
  }
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `HTTP ${response.status}`);
  }
  return response.json();
}

async function fetchFromProxy(symbol, period, limit) {
  const params = new URLSearchParams({ symbol, period, limit: String(limit) });
  return fetchJson(`/api/market?${params.toString()}`);
}

async function fetchDirect(symbol, period, limit) {
  const klineParams = new URLSearchParams({ symbol, interval: period, limit: String(limit) });
  const oiParams = new URLSearchParams({ symbol, period, limit: String(limit) });
  const [klines, openInterest] = await Promise.all([
    fetchJson(`${DIRECT_BASE}/fapi/v1/klines?${klineParams.toString()}`),
    fetchJson(`${DIRECT_BASE}/futures/data/openInterestHist?${oiParams.toString()}`),
  ]);
  return { source: "direct", symbol, period, klines, openInterest };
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
        results[index] = { status: "rejected", reason: error };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function fetchLeaderboardSymbolsDirect() {
  try {
    const info = await fetchJson(`${DIRECT_BASE}/fapi/v1/exchangeInfo`);
    const symbols = (info.symbols || [])
      .filter((item) => item.status === "TRADING" && item.contractType === "PERPETUAL" && item.quoteAsset === "USDT")
      .map((item) => item.symbol)
      .sort();
    return symbols.length ? symbols : FALLBACK_LEADERBOARD_SYMBOLS;
  } catch (error) {
    return FALLBACK_LEADERBOARD_SYMBOLS;
  }
}

async function fetchLeaderboardFromProxy(period) {
  const params = new URLSearchParams({ period });
  return fetchJson(`/api/leaderboard?${params.toString()}`);
}

async function fetchLeaderboardDirect(period) {
  const symbols = await fetchLeaderboardSymbolsDirect();
  const settled = await mapWithLimit(
    symbols,
    LEADERBOARD_CONCURRENCY,
    async (symbol) => {
      const params = new URLSearchParams({ symbol, period, limit: "2" });
      const openInterest = await fetchJson(`${DIRECT_BASE}/futures/data/openInterestHist?${params.toString()}`);
      const interest = parseOpenInterest(openInterest);
      if (interest.length < 2) throw new Error(`${symbol} OI 資料不足`);
      const previous = interest.at(-2);
      const current = interest.at(-1);
      return buildLeaderboardItem(symbol, previous, current);
    },
  );

  return {
    source: "direct",
    period,
    generatedAt: Date.now(),
    symbols,
    items: settled.filter((result) => result.status === "fulfilled").map((result) => result.value),
  };
}

async function loadLeaderboard(period) {
  if (location.protocol === "http:" || location.protocol === "https:") {
    try {
      return await fetchLeaderboardFromProxy(period);
    } catch (error) {
      try {
        return await fetchLeaderboardDirect(period);
      } catch (directError) {
        directError.message = `${directError.message}；排行榜代理錯誤：${error.message}`;
        throw directError;
      }
    }
  }
  return fetchLeaderboardDirect(period);
}

async function loadMarket(symbol, period, limit) {
  if (location.protocol === "http:" || location.protocol === "https:") {
    try {
      return await fetchFromProxy(symbol, period, limit);
    } catch (error) {
      try {
        return fetchDirect(symbol, period, limit);
      } catch (directError) {
        directError.message = `${directError.message}；本地代理錯誤：${error.message}`;
        throw directError;
      }
    }
  }
  return fetchDirect(symbol, period, limit);
}

function parseKlines(rawKlines) {
  const now = Date.now();
  return rawKlines
    .map((row) => ({
      openTime: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      closeTime: Number(row[6]),
      quoteVolume: Number(row[7]),
      trades: Number(row[8]),
    }))
    .filter((row) => Number.isFinite(row.close) && row.closeTime <= now);
}

function parseOpenInterest(rawInterest) {
  return rawInterest
    .map((row) => ({
      timestamp: Number(row.timestamp),
      openInterest: Number(row.sumOpenInterest),
      openInterestValue: Number(row.sumOpenInterestValue),
    }))
    .filter((row) => Number.isFinite(row.openInterest));
}

function bucket(timestamp, periodMs) {
  return Math.floor(timestamp / periodMs) * periodMs;
}

function pairSeries(klines, interest, periodMs) {
  const interestByBucket = new Map();
  interest.forEach((point) => {
    interestByBucket.set(bucket(point.timestamp, periodMs), point);
  });

  const paired = klines
    .map((candle) => {
      const oiPoint =
        interestByBucket.get(bucket(candle.openTime, periodMs)) ||
        interestByBucket.get(bucket(candle.closeTime, periodMs));

      if (!oiPoint) return null;

      return {
        time: candle.closeTime,
        price: candle.close,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        volume: candle.volume,
        quoteVolume: candle.quoteVolume,
        trades: candle.trades,
        oi: oiPoint.openInterest,
        oiValue: oiPoint.openInterestValue,
      };
    })
    .filter(Boolean);

  if (paired.length >= 2) return paired;

  const count = Math.min(klines.length, interest.length);
  return Array.from({ length: count }, (_, index) => {
    const candle = klines[klines.length - count + index];
    const oiPoint = interest[interest.length - count + index];
    return {
      time: candle.closeTime,
      price: candle.close,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      volume: candle.volume,
      quoteVolume: candle.quoteVolume,
      trades: candle.trades,
      oi: oiPoint.openInterest,
      oiValue: oiPoint.openInterestValue,
    };
  });
}

function pctChange(current, previous) {
  if (!previous) return 0;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function buildLeaderboardItem(symbol, previous, current) {
  const currentOi = current.openInterest;
  const previousOi = previous.openInterest;
  const currentOiValue = current.openInterestValue;
  const previousOiValue = previous.openInterestValue;
  const delta = currentOiValue - previousOiValue;
  const deltaPct = pctChange(currentOiValue, previousOiValue);
  return {
    symbol,
    currentOi,
    previousOi,
    currentOiValue,
    previousOiValue,
    delta,
    deltaPct,
    timestamp: current.timestamp,
  };
}

function buildMetric({ label, current, previous, suffix = "", decimals = 2 }) {
  const dir = direction(current, previous);
  const delta = current - previous;
  const pct = pctChange(current, previous);

  return `
    <article class="metric-card">
      <div class="metric-top">
        <span class="metric-label">${label}</span>
        <span class="direction-pill ${dir}">${arrow(dir)} ${directionLabel(dir)}</span>
      </div>
      <div class="metric-value">${formatNumber(current, decimals)}${suffix}</div>
      <div class="metric-delta">
        <span>上一根 ${formatNumber(previous, decimals)}${suffix}</span>
        <strong>${formatSigned(delta, decimals)} / ${formatPct(pct)}</strong>
      </div>
    </article>
  `;
}

function renderMetrics(series) {
  const latest = series.at(-1);
  const previous = series.at(-2);
  els.metricGrid.innerHTML = [
    buildMetric({ label: "價格 (USDT)", current: latest.price, previous: previous.price, suffix: " USDT", decimals: 4 }),
    buildMetric({ label: "OI 未平倉價值 (USDT)", current: latest.oiValue, previous: previous.oiValue, suffix: " USDT", decimals: 2 }),
    buildMetric({ label: "成交額 (USDT)", current: latest.quoteVolume, previous: previous.quoteVolume, suffix: " USDT", decimals: 2 }),
  ].join("");
}

function normalize(value, min, max, top, bottom) {
  if (max === min) return (top + bottom) / 2;
  return bottom - ((value - min) / (max - min)) * (bottom - top);
}

function makePath(series, key, top, bottom) {
  const values = series.map((point) => point[key]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const width = 1000;
  const left = 52;
  const right = 28;
  const usable = width - left - right;

  return series
    .map((point, index) => {
      const x = left + (index / Math.max(series.length - 1, 1)) * usable;
      const y = normalize(point[key], min, max, top, bottom);
      return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
}

function renderChart(series) {
  const height = 420;
  const width = 1000;
  const left = 52;
  const right = 28;
  const top = 42;
  const mid = 272;
  const bottom = 378;
  const usable = width - left - right;
  const quoteVolumes = series.map((point) => point.quoteVolume);
  const maxQuoteVolume = Math.max(...quoteVolumes);
  const gridLines = [42, 99.5, 157, 214.5, 272, 325, 378];
  const volumeWidth = Math.max(3, Math.min(18, (usable / series.length) * 0.56));

  const grid = gridLines
    .map((y) => `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" stroke="#eeeeea" />`)
    .join("");

  const volumeBars = series
    .map((point, index) => {
      const x = left + (index / Math.max(series.length - 1, 1)) * usable - volumeWidth / 2;
      const barHeight = maxQuoteVolume ? (point.quoteVolume / maxQuoteVolume) * (bottom - 300) : 0;
      return `<rect x="${x.toFixed(2)}" y="${(bottom - barHeight).toFixed(2)}" width="${volumeWidth.toFixed(
        2,
      )}" height="${barHeight.toFixed(2)}" rx="2" fill="rgba(89, 111, 141, 0.22)" />`;
    })
    .join("");

  const pricePath = makePath(series, "price", top, mid);
  const oiPath = makePath(series, "oiValue", top, mid);
  const firstLabel = formatTime(series[0].time);
  const lastLabel = formatTime(series.at(-1).time);

  els.trendChart.setAttribute("viewBox", `0 0 ${width} ${height}`);
  els.trendChart.innerHTML = `
    <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"></rect>
    ${grid}
    <line x1="${left}" y1="${mid}" x2="${width - right}" y2="${mid}" stroke="#deded8" stroke-dasharray="6 8" />
    ${volumeBars}
    <path d="${pricePath}" fill="none" stroke="var(--price)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    <path d="${oiPath}" fill="none" stroke="var(--oi)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    <text x="${left}" y="404" fill="#757575" font-size="12">${firstLabel}</text>
    <text x="${width - right}" y="404" fill="#757575" font-size="12" text-anchor="end">${lastLabel}</text>
    <text x="${left}" y="28" fill="#050505" font-size="12">價格 / OI 價值皆以 USDT 顯示</text>
    <text x="${left}" y="294" fill="#596f8d" font-size="12">成交額(USDT)</text>
    <g id="hoverLayer"></g>
  `;
}

function renderSignal(series) {
  const latest = series.at(-1);
  const previous = series.at(-2);
  const dirs = {
    price: direction(latest.price, previous.price),
    oi: direction(latest.oiValue, previous.oiValue),
    volume: direction(latest.quoteVolume, previous.quoteVolume),
  };
  const active =
    scenarios.find((item) => item.match(dirs)) || {
      title: "方向混合",
      text: "價格、OI、成交量沒有形成明確同向組合，短線先看下一根是否突破區間。",
      score: "觀察",
      bias: "flat",
    };
  let signalText = active.text;

  if (dirs.volume === "up" && active.bias === "up") {
    signalText = "新部位正在進場，成交量也同步放大，短線動能較容易延續。";
  }
  if (dirs.volume === "up" && active.bias === "down") {
    signalText = "下跌伴隨 OI 與成交量增加，短線賣壓較明顯，反彈需要先看到 OI 降溫。";
  }

  els.signalScore.className = `signal-score ${active.bias}`;
  els.signalScore.innerHTML = `<span>${active.score}</span>`;
  els.signalTitle.textContent = active.title;
  els.signalCopy.textContent = signalText;
  els.signalStamp.textContent = `${formatTime(latest.time)} / ${PERIODS[state.period].label}`;
  els.scenarioList.innerHTML = scenarios
    .map(
      (item) => `
        <div class="scenario-row ${item.title === active.title ? "active" : ""}">
          <span class="scenario-key">${item.key}</span>
          <p>${item.text}</p>
        </div>
      `,
    )
    .join("");
}

function renderTable(series) {
  const rows = series.slice(-14).reverse();
  els.historyBody.innerHTML = rows
    .map((point, index) => {
      const previous = series[series.length - 1 - index - 1];
      const dirs = previous
        ? {
            price: direction(point.price, previous.price),
            oi: direction(point.oiValue, previous.oiValue),
            volume: direction(point.quoteVolume, previous.quoteVolume),
          }
        : { price: "flat", oi: "flat", volume: "flat" };

      return `
        <tr>
          <td>${formatTime(point.time)}</td>
          <td>${formatNumber(point.price, 4)}</td>
          <td>${formatNumber(point.oiValue, 2)}</td>
          <td>${formatNumber(point.quoteVolume, 2)}</td>
          <td>
            <span class="combo">
              <span class="${dirs.price}">P${arrow(dirs.price)}</span>
              <span class="${dirs.oi}">OI${arrow(dirs.oi)}</span>
              <span class="${dirs.volume}">V${arrow(dirs.volume)}</span>
            </span>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderLeaderboardRows(items, type) {
  const emptyText = type === "up" ? "目前沒有明顯 OI 增幅" : "目前沒有明顯 OI 跌幅";
  if (!items.length) return `<div class="leaderboard-empty">${emptyText}</div>`;

  return items
    .map((item, index) => {
      const dir = item.deltaPct > 0 ? "up" : item.deltaPct < 0 ? "down" : "flat";
      return `
        <button class="leaderboard-row" type="button" data-symbol="${item.symbol}" title="切換到 ${item.symbol}">
          <span class="rank">${String(index + 1).padStart(2, "0")}</span>
          <span class="leader-symbol">${item.symbol.replace("USDT", "")}</span>
          <span class="leader-oi">${formatNumber(item.currentOiValue, 2)} U</span>
          <span class="leader-change ${dir}">${formatPct(item.deltaPct)}</span>
        </button>
      `;
    })
    .join("");
}

function renderLeaderboard(payload) {
  const items = (payload.items || []).filter((item) => Number.isFinite(item.deltaPct));
  const gainers = items
    .filter((item) => item.deltaPct > 0)
    .sort((a, b) => b.deltaPct - a.deltaPct)
    .slice(0, 8);
  const losers = items
    .filter((item) => item.deltaPct < 0)
    .sort((a, b) => a.deltaPct - b.deltaPct)
    .slice(0, 8);
  const latestTimestamp = items.reduce((latest, item) => Math.max(latest, item.timestamp || 0), 0);
  const symbolCount = (payload.symbols || []).length || items.length;

  els.oiGainers.innerHTML = renderLeaderboardRows(gainers, "up");
  els.oiLosers.innerHTML = renderLeaderboardRows(losers, "down");
  els.leaderboardCaption.textContent = `${PERIODS[state.period].label} OI 價值變化 / Binance ${symbolCount} 個 USDT 永續合約 / ${formatTime(latestTimestamp)}`;
}

function showLeaderboardLoading() {
  const loading = `<div class="leaderboard-empty">讀取排行榜...</div>`;
  els.oiGainers.innerHTML = loading;
  els.oiLosers.innerHTML = loading;
}

function showLeaderboardError(message) {
  const error = `<div class="leaderboard-empty">${message}</div>`;
  els.oiGainers.innerHTML = error;
  els.oiLosers.innerHTML = error;
}

function renderRange(series) {
  const first = series[0];
  const latest = series.at(-1);
  els.priceHeader.textContent = "價格 (USDT)";
  els.oiHeader.textContent = "OI 價值 (USDT)";
  els.volumeHeader.textContent = "成交額 (USDT)";
  els.rangeLabel.textContent = `${formatTime(first.time)} - ${formatTime(latest.time)}，共 ${series.length} 筆`;
  els.tableCaption.textContent = `${state.symbol} / ${PERIODS[state.period].label} / OI 與成交量皆以 USDT 顯示`;
}

function renderAll(series) {
  state.series = series;
  renderRange(series);
  renderMetrics(series);
  renderChart(series);
  renderSignal(series);
  renderTable(series);
  updateHover(null);
}

function showEmpty(message) {
  els.metricGrid.innerHTML = `
    <article class="metric-card"><div class="empty-state">${message}</div></article>
    <article class="metric-card"><div class="empty-state">--</div></article>
    <article class="metric-card"><div class="empty-state">--</div></article>
  `;
  els.trendChart.innerHTML = `<foreignObject width="100%" height="100%"><div class="empty-state">${message}</div></foreignObject>`;
  els.historyBody.innerHTML = "";
  els.signalScore.className = "signal-score flat";
  els.signalScore.innerHTML = "<span>--</span>";
  els.signalTitle.textContent = "沒有資料";
  els.signalCopy.textContent = message;
}

async function refresh() {
  const symbol = normalizeSymbol(els.symbolInput.value || "BTCUSDT");
  const period = els.periodSelect.value;
  const limit = Number(els.limitSelect.value);

  els.symbolInput.value = symbol;
  state.symbol = symbol;
  state.period = period;

  setLoading(true);
  showLeaderboardLoading();
  setStatus("loading", `讀取 ${symbol} ${PERIODS[period].label} Binance API`);

  try {
    const [payload, leaderboardPayload] = await Promise.all([loadMarket(symbol, period, limit), loadLeaderboard(period)]);
    const klines = parseKlines(payload.klines);
    const interest = parseOpenInterest(payload.openInterest);
    const series = pairSeries(klines, interest, PERIODS[period].ms);

    if (series.length < 2) {
      throw new Error("Binance 回傳資料不足，無法做前後比較。");
    }

    renderAll(series);
    renderLeaderboard(leaderboardPayload);
    setStatus("ready", `Binance API 已更新：${symbol} ${PERIODS[period].label}`);
    els.lastUpdated.textContent = `本機時間 ${formatTime(Date.now(), { second: "2-digit" })}`;
  } catch (error) {
    console.error(error);
    setStatus("error", "Binance API 讀取失敗");
    els.lastUpdated.textContent = formatTime(Date.now(), { second: "2-digit" });
    showEmpty(error.message || "請稍後再試");
    showLeaderboardError("排行榜讀取失敗");
  } finally {
    setLoading(false);
  }
}

function updateHover(event) {
  const hoverLayer = document.querySelector("#hoverLayer");
  if (!hoverLayer || !state.series.length || !event) {
    if (hoverLayer) hoverLayer.innerHTML = "";
    els.chartTooltip.style.display = "none";
    return;
  }

  const rect = els.trendChart.getBoundingClientRect();
  const xRatio = (event.clientX - rect.left) / rect.width;
  const index = Math.max(0, Math.min(state.series.length - 1, Math.round(xRatio * (state.series.length - 1))));
  const point = state.series[index];
  const x = 52 + (index / Math.max(state.series.length - 1, 1)) * (1000 - 52 - 28);

  hoverLayer.innerHTML = `<line x1="${x}" y1="36" x2="${x}" y2="382" stroke="#777777" stroke-width="1.2" stroke-dasharray="5 7" />`;
  els.chartTooltip.style.display = "block";
  const tooltipX = Math.min(rect.width - 210, Math.max(12, event.clientX - rect.left + 14));
  const tooltipY = Math.min(rect.height - 142, Math.max(12, event.clientY - rect.top + 14));
  els.chartTooltip.style.transform = `translate(${tooltipX}px, ${tooltipY}px)`;
  els.chartTooltip.innerHTML = `
    <strong>${formatTime(point.time, { second: "2-digit" })}</strong>
    <span>價格 <b>${formatNumber(point.price, 4)} USDT</b></span>
    <span>OI 價值 <b>${formatNumber(point.oiValue, 2)} USDT</b></span>
    <span>成交額 <b>${formatNumber(point.quoteVolume, 2)} USDT</b></span>
  `;
}

function configureAutoRefresh() {
  clearInterval(state.timer);
  state.timer = null;
  if (els.autoRefresh.checked) {
    state.timer = setInterval(refresh, Math.min(PERIODS[els.periodSelect.value].ms, 60_000));
  }
}

els.controls.addEventListener("submit", (event) => {
  event.preventDefault();
  refresh();
});

document.addEventListener("click", (event) => {
  const row = event.target.closest(".leaderboard-row");
  if (!row) return;
  const symbol = row.dataset.symbol;
  if (!symbol) return;
  els.symbolInput.value = symbol;
  refresh();
});

els.autoRefresh.addEventListener("change", configureAutoRefresh);
els.periodSelect.addEventListener("change", configureAutoRefresh);
els.chartWrap.addEventListener("mousemove", updateHover);
els.chartWrap.addEventListener("mouseleave", () => updateHover(null));

refresh();
