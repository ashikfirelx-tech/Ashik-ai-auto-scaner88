import express from "express";
import cors from "cors";
import multer from "multer";
import OpenAI from "openai";

const app = express();
const PORT = process.env.PORT || 10000;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.5";
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || "*";

app.use(cors({
  origin: FRONTEND_ORIGIN === "*" ? true : FRONTEND_ORIGIN.split(",").map(x => x.trim()),
  methods: ["GET", "POST", "OPTIONS"]
}));
app.use(express.json({ limit: "1mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    const ok = ["image/png", "image/jpeg", "image/webp"].includes(file.mimetype);
    cb(ok ? null : new Error("Only PNG, JPEG, and WEBP images are allowed"), ok);
  }
});

const history = [];
const CRYPTO_PAIRS = [
  "BTC/USDT", "ETH/USDT", "BNB/USDT", "SOL/USDT", "XRP/USDT",
  "ADA/USDT", "DOGE/USDT", "TRX/USDT", "AVAX/USDT", "LINK/USDT",
  "DOT/USDT", "LTC/USDT", "BCH/USDT", "TON/USDT", "SUI/USDT",
  "NEAR/USDT", "APT/USDT", "ETC/USDT", "ATOM/USDT", "FIL/USDT",
  "UNI/USDT", "AAVE/USDT", "OP/USDT", "ARB/USDT", "PEPE/USDT"
];

function saveSignal(signal) {
  history.unshift({ ...signal, updatedAt: new Date().toISOString() });
  if (history.length > 500) history.length = 500;
  return signal;
}

function sma(values, period) {
  if (values.length < period) return null;
  const part = values.slice(-period);
  return part.reduce((a, b) => a + b, 0) / period;
}

function rsi(values, period = 14) {
  if (values.length <= period) return null;
  let gains = 0, losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - (100 / (1 + rs));
}

function buildSignal(pair, closes) {
  const price = closes.at(-1);
  const s20 = sma(closes, 20);
  const s50 = sma(closes, 50);
  const rv = rsi(closes);
  if (s20 === null || s50 === null || rv === null) {
    throw new Error("Not enough candle data to calculate indicators");
  }

  let score = 0;
  if (price > s20) score++;
  if (price < s20) score--;
  if (s20 > s50) score++;
  if (s20 < s50) score--;
  if (rv >= 55 && rv < 70) score++;
  if (rv <= 45 && rv > 30) score--;
  if (rv >= 70 || rv <= 30) score = 0;

  const signal = score >= 2 ? "BUY" : score <= -2 ? "SELL" : "WAIT";
  const riskDistance = price * 0.01;
  const decimals = price < 1 ? 6 : price < 100 ? 4 : 2;
  const round = n => Number(n.toFixed(decimals));
  const buy = signal === "BUY";
  const sell = signal === "SELL";
  const direction = buy ? 1 : sell ? -1 : 0;
  return {
    pair, signal,
    reason: `Rule-based estimate: price vs SMA20/SMA50 and RSI(${rv.toFixed(1)}).`,
    entry: round(price),
    tp1: direction ? round(price + direction * riskDistance) : null,
    tp2: direction ? round(price + direction * riskDistance * 2) : null,
    tp3: direction ? round(price + direction * riskDistance * 3) : null,
    sl: direction ? round(price - direction * riskDistance) : null,
    confidence: `${Math.min(90, 50 + Math.abs(score) * 10)}%`,
    risk: "High - use position sizing",
    trend: s20 > s50 ? "UP" : s20 < s50 ? "DOWN" : "SIDEWAYS",
    rsi: Number(rv.toFixed(2)),
    sma20: round(s20),
    sma50: round(s50),
    source: "Binance public spot candles + rule-based indicators"
  };
}

async function getCryptoCandles(pair, timeframe = "15m") {
  const normalizedTimeframe = String(timeframe).toLowerCase();
  const allowed = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];
  if (!allowed.includes(normalizedTimeframe)) throw new Error("Unsupported timeframe");
  const symbol = pair.replace("/", "").toUpperCase();
  if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error("Invalid crypto pair");
  const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${normalizedTimeframe}&limit=100`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Market data provider returned ${response.status} for ${pair}`);
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length < 60) throw new Error(`No sufficient candle data for ${pair}`);
  return rows.map(row => Number(row[4]));
}

function requireCrypto(market) {
  if (market && !["CRYPTO", "ALL"].includes(market.toUpperCase())) {
    const err = new Error("Live data is currently configured for CRYPTO only. Forex, stocks, commodities and indices need a separate licensed data provider.");
    err.status = 501;
    throw err;
  }
}

app.get("/", (_req, res) => res.json({
  name: "ASHIK AI SCANNER API",
  status: "online",
  note: "Crypto market data is live; signals are estimates, not financial advice."
}));
app.get("/health", (_req, res) => res.json({ ok: true, service: "ashik-ai-scanner" }));

app.get("/api/universe", (req, res) => {
  const market = String(req.query.market || "ALL").toUpperCase();
  if (market === "ALL" || market === "CRYPTO") return res.json({ market, pairs: CRYPTO_PAIRS });
  return res.status(501).json({
    error: `${market} live symbols are not configured yet`,
    message: "Connect a suitable market-data provider for this market."
  });
});

app.post("/api/scan", async (req, res, next) => {
  try {
    const { pair = "BTC/USDT", market = "CRYPTO", timeframe = "15m" } = req.body || {};
    requireCrypto(market);
    const closes = await getCryptoCandles(pair, timeframe);
    const result = saveSignal(buildSignal(pair, closes));
    res.json(result);
  } catch (e) { next(e); }
});

app.post("/api/scan-batch", async (req, res, next) => {
  try {
    const { pairs = [], timeframe = "15m" } = req.body || {};
    if (!Array.isArray(pairs) || pairs.length < 1 || pairs.length > 25) {
      return res.status(400).json({ error: "Send between 1 and 25 crypto pairs." });
    }
    const results = await Promise.all(pairs.map(async pair => {
      try {
        const closes = await getCryptoCandles(String(pair), timeframe);
        return saveSignal(buildSignal(String(pair), closes));
      } catch (e) {
        return { pair: String(pair), signal: "WAIT", reason: e.message };
      }
    }));
    res.json({ results });
  } catch (e) { next(e); }
});

app.post("/api/analyze", upload.array("screenshots", 5), async (req, res, next) => {
  try {
    if (!OPENAI_API_KEY) {
      return res.status(503).json({
        error: "Screenshot AI is not configured",
        message: "Add OPENAI_API_KEY in Render Environment settings, then redeploy."
      });
    }
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: "Upload at least one chart screenshot." });
    const client = new OpenAI({ apiKey: OPENAI_API_KEY });
    const pair = req.body.pair || "Unknown";
    const timeframe = req.body.timeframe || "Unknown";
    const content = [
      {
        type: "input_text",
        text: `Analyze these trading-chart screenshots for ${pair}, timeframe ${timeframe}. Treat visible chart data as uncertain. Return ONLY valid JSON with keys signal (BUY, SELL, or WAIT), pair, reason, entry, tp1, tp2, tp3, sl, confidence, risk, trend, rsi, sma20, sma50. If exact values cannot be read, use null. Do not invent prices or indicators. Be conservative: if chart is unclear or evidence is mixed, signal must be WAIT. This is educational analysis, not financial advice.`
      },
      ...files.map(file => ({
        type: "input_image",
        detail: "high",
        image_url: `data:${file.mimetype};base64,${file.buffer.toString("base64")}`
      }))
    ];
    const response = await client.responses.create({
      model: OPENAI_MODEL,
      input: [{ role: "user", content }]
    });
    const raw = response.output_text || "";
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("AI did not return valid JSON");
    const data = JSON.parse(match[0]);
    if (!["BUY", "SELL", "WAIT"].includes(data.signal)) data.signal = "WAIT";
    data.pair = data.pair || pair;
    data.reason = data.reason || "Chart image review; some values may be uncertain.";
    data.source = "AI vision review of uploaded chart image";
    saveSignal(data);
    res.json(data);
  } catch (e) { next(e); }
});

app.get("/api/dashboard", (_req, res) => {
  res.json({
    totalSignals: history.length,
    buySignals: history.filter(x => x.signal === "BUY").length,
    sellSignals: history.filter(x => x.signal === "SELL").length,
    waitSignals: history.filter(x => x.signal === "WAIT").length,
    latestSignals: history.slice(0, 10)
  });
});

app.get("/api/history", (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 100));
  res.json(history.slice(0, limit));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  const status = err.status || (err.name === "MulterError" ? 400 : 500);
  res.status(status).json({ error: err.message || "Server error" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`ASHIK AI SCANNER API listening on ${PORT}`);
});
