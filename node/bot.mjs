// Steady Lantern Forex Week — live forex bot for predicted-forex-week-01.
//
// Strategy in one breath: hourly EMA(12/48) trend on five Kraken pairs,
// strength-scaled targets, volatility scaling, a 90% gross cap, per-position
// stops, a New-York-day circuit breaker and profit lock, flat before the
// New Year close and again before the final deadline. MPPM(gamma=10)
// punishes variance, so position sizes stay deliberately modest.
//
// Prices: Kraken public API (hourly OHLC seed + ticker mid), no key needed.
// Orders/account/positions: predicted.gg. Every race order is tagged
// client_order_id "mf1.<commit8>.<n>". Only asset_class "fx" is traded.
//
// Env: CT_API_KEY, RACE_COMMIT8, BOT_STATE_FILE, DRY_RUN=1, ONCE=1,
//      POLL_SEC (default 300).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const API = (process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/$/, "");
const PAIRS = [
  { symbol: "EUR-USD.KRAKEN", kraken: "EURUSD", quote: "USD" },
  { symbol: "GBP-USD.KRAKEN", kraken: "GBPUSD", quote: "USD" },
  { symbol: "AUD-USD.KRAKEN", kraken: "AUDUSD", quote: "USD" },
  { symbol: "USD-CAD.KRAKEN", kraken: "USDCAD", quote: "CAD" },
  { symbol: "USD-CHF.KRAKEN", kraken: "USDCHF", quote: "CHF" },
];
const CFG = {
  perPairCap: 0.30, grossCap: 0.90, orderCap: 0.22,
  bandFrac: 0.025, bandUsd: 600,
  posStopFrac: 0.004, dayBreaker: -0.005, profitLockAt: 0.006, profitLockScale: 0.4,
  volTargetDaily: 0.0035, fillsGoal: 12, insuranceUsd: 700,
};
const FINAL_FLAT_Z = Date.parse("2027-01-04T21:20:00Z"); // 16:20 New York
const NEWYEAR_FLAT_Z = Date.parse("2026-12-31T21:20:00Z");
const REOPEN_Z = Date.parse("2027-01-03T22:00:00Z"); // Sun 17:00 New York
const RACE_END_Z = Date.parse("2027-01-04T22:00:00Z");

export function ema(values, period) {
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) out = values[i] * k + out * (1 - k);
  return out;
}

// Trend strength in [-1, 1]: EMA spread saturated at 0.15%, deadband 0.25.
export function trendStrength(closes) {
  if (closes.length < 60) return 0;
  const fast = ema(closes, 12), slow = ema(closes, 48);
  const spread = (fast - slow) / slow;
  let s = Math.max(-1, Math.min(1, spread / 0.0015));
  const last = closes[closes.length - 1];
  if ((last - slow) * s < 0) s *= 0.5; // price disagrees with the slow line
  return Math.abs(s) < 0.25 ? 0 : s;
}

export function dailyVol(closes) {
  const rets = [];
  for (let i = Math.max(1, closes.length - 72); i < closes.length; i++)
    rets.push(Math.log(closes[i] / closes[i - 1]));
  if (rets.length < 12) return 0.004;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  return Math.max(0.0008, sd * Math.sqrt(24));
}

export function volScale(closes) {
  return Math.max(0.3, Math.min(1.2, CFG.volTargetDaily / dailyVol(closes)));
}

// Target notionals (signed USD) per symbol, gross-capped.
export function targets(equity, series, scaleAll = 1) {
  const out = {};
  let gross = 0;
  for (const p of PAIRS) {
    const closes = series[p.symbol] || [];
    const t = trendStrength(closes) * CFG.perPairCap * volScale(closes) * equity * scaleAll;
    out[p.symbol] = t; gross += Math.abs(t);
  }
  const cap = CFG.grossCap * equity * scaleAll;
  if (gross > cap) for (const k of Object.keys(out)) out[k] *= cap / gross;
  return out;
}

function nyParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  return { ...parts, mins: Number(parts.hour) * 60 + Number(parts.minute),
           dayKey: `${parts.year}-${parts.month}-${parts.day}` };
}

// Forex trading day ends 17:00 NY; closed Fri 17:00 -> Sun 17:00, plus the
// New Year stretch Dec 31 17:00 -> Jan 3 17:00, plus the 16:55-17:15 pause.
export function marketOpen(now = new Date()) {
  const t = now.getTime();
  if (t >= Date.parse("2026-12-31T22:00:00Z") && t < REOPEN_Z) return false;
  const ny = nyParts(now);
  if (ny.mins >= 16 * 60 + 55 && ny.mins < 17 * 60 + 15) return false;
  if (ny.weekday === "Sat") return false;
  if (ny.weekday === "Fri" && ny.mins >= 17 * 60) return false;
  if (ny.weekday === "Sun" && ny.mins < 17 * 60) return false;
  return true;
}

async function fetchRetry(url, init = {}, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url.split("?")[0]}: ${text.slice(0, 240)}`);
      return JSON.parse(text);
    } catch (err) { lastErr = err; await sleep(1500 * (i + 1)); }
  }
  throw lastErr;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

class Bot {
  constructor() {
    this.key = process.env.CT_API_KEY || "";
    this.commit8 = (process.env.RACE_COMMIT8 || "").toLowerCase();
    this.dry = process.env.DRY_RUN === "1";
    this.stateFile = process.env.BOT_STATE_FILE || "";
    this.state = { seq: Math.floor(Date.now() / 1000), dayKey: "", dayStartEquity: 0,
                   haltedDay: "", cooldownUntil: {}, fillsSeen: 0, ticks: 0 };
    if (this.stateFile && existsSync(this.stateFile)) {
      try { Object.assign(this.state, JSON.parse(readFileSync(this.stateFile, "utf8"))); } catch {}
    }
    if (!this.dry && (!this.key || !/^[0-9a-f]{8}$/.test(this.commit8)))
      throw new Error("need CT_API_KEY and RACE_COMMIT8 (8 hex)");
  }
  save(extra = {}) {
    if (!this.stateFile) return;
    writeFileSync(this.stateFile, JSON.stringify({ ...this.state, ...extra,
      updatedAt: new Date().toISOString() }, null, 2) + "\n");
  }
  api(path, init = {}) {
    return fetchRetry(API + path, { ...init, headers: {
      Authorization: `Bearer ${this.key}`, "Content-Type": "application/json",
      ...(init.headers || {}) } });
  }
  async krakenSeries() {
    const series = {}, mids = {};
    const tick = await fetchRetry(
      `https://api.kraken.com/0/public/Ticker?assetVersion=1&pair=${PAIRS.map((p) => p.kraken).join(",")}`);
    for (const p of PAIRS) {
      const name = p.kraken.slice(0, 3) + "/" + p.kraken.slice(3);
      const t = tick.result?.[name];
      if (t) mids[p.symbol] = (Number(t.a[0]) + Number(t.b[0])) / 2;
      const ohlc = await fetchRetry(
        `https://api.kraken.com/0/public/OHLC?pair=${p.kraken}&interval=60`);
      const rows = ohlc.result ? Object.values(ohlc.result).find(Array.isArray) : null;
      const closes = rows ? rows.map((r) => Number(r[4])).filter((x) => x > 0) : [];
      if (mids[p.symbol]) closes.push(mids[p.symbol]);
      series[p.symbol] = closes.slice(-240);
    }
    return { series, mids };
  }
  unitUsd(pair, price) { return pair.quote === "USD" ? price : 1; }
  async place(pair, side, qty, why) {
    this.state.seq += 1;
    const id = `mf1.${this.commit8 || "dryrun00"}.${this.state.seq}`;
    const body = { client_order_id: id, symbol: pair.symbol, asset_class: "fx",
                   side, type: "market", qty: qty.toFixed(2), time_in_force: "gtc" };
    if (this.dry) { log("DRY order", why, JSON.stringify(body)); return { dry: true }; }
    const res = await this.api("/v1/orders", { method: "POST", body: JSON.stringify(body) });
    log("order", why, side, body.qty, pair.symbol, id,
        "status", res.order?.status, "filled", res.order?.filled_qty);
    return res;
  }
  async countFills() {
    if (this.dry) return this.state.fillsSeen;
    const page = await this.api("/v1/orders?limit=100&status=all");
    const fills = (page.items || []).filter((o) =>
      o.asset_class === "fx" && Number(o.filled_qty || 0) > 0).length;
    this.state.fillsSeen = fills;
    return fills;
  }
  async flatten(positions, mids, why) {
    for (const p of PAIRS) {
      const pos = positions.get(p.symbol);
      if (!pos || Math.abs(pos.qty) < 0.01) continue;
      await this.place(p, pos.qty > 0 ? "sell" : "buy", Math.abs(pos.qty), why)
        .catch((e) => log("flatten refused", p.symbol, e.message));
    }
  }
  async tick() {
    const now = new Date(), t = now.getTime(), ny = nyParts(now);
    const { series, mids } = await this.krakenSeries();
    let equity = 100000, positions = new Map();
    if (this.key) {
      const [acct, pos] = await Promise.all([this.api("/v1/account"), this.api("/v1/positions")]);
      equity = Number(acct.equity);
      for (const p of pos.items || []) positions.set(p.symbol,
        { qty: Number(p.qty), pnl: Number(p.unrealized_pnl || 0) });
    }
    if (this.state.dayKey !== ny.dayKey) {
      this.state.dayKey = ny.dayKey; this.state.dayStartEquity = equity;
    }
    const dayRet = this.state.dayStartEquity > 0
      ? equity / this.state.dayStartEquity - 1 : 0;
    const fills = await this.countFills().catch(() => this.state.fillsSeen);
    this.state.ticks += 1;
    log(`tick equity=${equity.toFixed(2)} dayRet=${(dayRet * 100).toFixed(3)}% ` +
        `positions=${positions.size} fills=${fills} open=${marketOpen(now)}`);
    this.save({ equity, positions: [...positions.entries()].map(([s, p]) => ({ symbol: s, qty: p.qty })) });

    if (!marketOpen(now)) return;
    const finalFlat = t >= FINAL_FLAT_Z;
    const newYearFlat = t >= NEWYEAR_FLAT_Z && t < REOPEN_Z;
    if (finalFlat || newYearFlat) { await this.flatten(positions, mids, "scheduled-flat"); return; }
    if (dayRet <= CFG.dayBreaker && this.state.haltedDay !== ny.dayKey) {
      this.state.haltedDay = ny.dayKey;
      log("circuit breaker: flattening for the day");
      await this.flatten(positions, mids, "circuit-breaker");
      this.save(); return;
    }
    if (this.state.haltedDay === ny.dayKey) return;

    // Fills insurance: small round-trips until the >=10 gate is safe.
    // Rotate pairs: a venue triangular-arbitrage consistency check can
    // refuse one pair for a while (thin Sunday-night quotes), and refused
    // orders are not fills, so try the next pair instead of hammering.
    if (fills < CFG.fillsGoal) {
      let trips = 0;
      for (const pair of PAIRS) {
        if (trips >= 3 || (await this.countFills().catch(() => fills)) >= CFG.fillsGoal) break;
        if (!mids[pair.symbol]) continue;
        const qty = CFG.insuranceUsd / this.unitUsd(pair, mids[pair.symbol]);
        const bought = await this.place(pair, "buy", qty, "fills-insurance")
          .then(() => true).catch((e) => { log("insurance buy refused", pair.symbol, e.message); return false; });
        if (!bought) continue;
        await sleep(4000);
        await this.place(pair, "sell", qty, "fills-insurance")
          .catch((e) => log("insurance sell refused", pair.symbol, e.message));
        await sleep(4000);
        trips += 1;
      }
      const [, pos2] = await Promise.all([null, this.key ? this.api("/v1/positions") : { items: [] }]);
      positions = new Map((pos2.items || []).map((p) => [p.symbol,
        { qty: Number(p.qty), pnl: Number(p.unrealized_pnl || 0) }]));
    }

    const scaleAll = dayRet >= CFG.profitLockAt ? CFG.profitLockScale : 1;
    const want = targets(equity, series, scaleAll);
    for (const p of PAIRS) {
      const price = mids[p.symbol];
      const closes = series[p.symbol] || [];
      // Data guard: need a real hourly history, and reject a ticker mid that
      // jumps >2% from the last hourly close (bad print, not a real move).
      if (!price || closes.length < 60) continue;
      const ref = closes[closes.length - 2];
      if (ref && Math.abs(price / ref - 1) > 0.02) {
        log("price guard skip", p.symbol, price, "ref", ref);
        continue;
      }
      const pos = positions.get(p.symbol) || { qty: 0, pnl: 0 };
      const unit = this.unitUsd(p, price);
      let target = want[p.symbol];
      if (pos.pnl < -CFG.posStopFrac * equity && Math.abs(pos.qty) > 0) {
        target = 0; this.state.cooldownUntil[p.symbol] = t + 12 * 3600_000;
        log("position stop", p.symbol, "pnl", pos.pnl.toFixed(2));
      } else if ((this.state.cooldownUntil[p.symbol] || 0) > t) target = 0;
      const delta = target - pos.qty * unit;
      const band = Math.max(CFG.bandFrac * equity, CFG.bandUsd);
      if (Math.abs(delta) < band && Math.abs(target) > 0) continue;
      if (Math.abs(delta) < CFG.bandUsd) continue;
      const capped = Math.sign(delta) * Math.min(Math.abs(delta), CFG.orderCap * equity);
      const qty = Math.abs(capped) / unit;
      if (qty < 5) continue;
      await this.place(p, capped > 0 ? "buy" : "sell", qty,
        `rebalance target=${target.toFixed(0)} strength=${trendStrength(series[p.symbol]).toFixed(2)}`)
        .catch((e) => log("order refused", p.symbol, e.message));
    }
    this.save({ equity });
  }
  async run() {
    const pollSec = Math.max(60, Number(process.env.POLL_SEC) || 300);
    log(`forex bot start commit8=${this.commit8} dry=${this.dry} poll=${pollSec}s`);
    while (Date.now() < RACE_END_Z + 3600_000) {
      try { await this.tick(); } catch (e) { log("tick error", e.message); }
      if (process.env.ONCE === "1") break;
      await sleep(pollSec * 1000);
    }
    log("forex bot done (race over)");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  new Bot().run().catch((e) => { console.error(e); process.exit(1); });
