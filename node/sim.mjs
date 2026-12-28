// Offline checks + synthetic walk-forward for the forex bot. No keys, no network.
// Run: node node/sim.mjs
import { ema, trendStrength, dailyVol, volScale, targets, marketOpen } from "./bot.mjs";

let failures = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "ok  " : "FAIL"} ${name} ${extra}`);
  if (!cond) failures++;
};

// Unit checks
check("ema of constant series", Math.abs(ema([2, 2, 2, 2], 3) - 2) < 1e-12);
const up = Array.from({ length: 120 }, (_, i) => 1.05 * Math.exp(0.0004 * i));
const down = Array.from({ length: 120 }, (_, i) => 1.05 * Math.exp(-0.0004 * i));
const flat = Array.from({ length: 120 }, () => 1.05);
check("uptrend strength positive", trendStrength(up) > 0.5, trendStrength(up).toFixed(2));
check("downtrend strength negative", trendStrength(down) < -0.5, trendStrength(down).toFixed(2));
check("flat strength zero (deadband)", trendStrength(flat) === 0);
check("daily vol floor", dailyVol(flat) >= 0.0008);
check("vol scale bounded", volScale(up) >= 0.3 && volScale(up) <= 1.2);
const tg = targets(100000, { "EUR-USD.KRAKEN": up, "GBP-USD.KRAKEN": up,
  "AUD-USD.KRAKEN": up, "USD-CAD.KRAKEN": down, "USD-CHF.KRAKEN": down });
const gross = Object.values(tg).reduce((a, b) => a + Math.abs(b), 0);
check("gross cap 90%", gross <= 90000 + 1, `gross=${gross.toFixed(0)}`);
check("market closed New Year stretch", !marketOpen(new Date("2027-01-01T15:00:00Z")));
check("market closed rollover pause", !marketOpen(new Date("2026-12-29T21:58:00Z"))); // 16:58 NY
check("market open Monday morning NY", marketOpen(new Date("2026-12-28T15:00:00Z")));

// Seeded synthetic walk-forward: 5 pairs, hourly, 5 trading days, 1bp cost
// on traded notional, daily breaker + profit lock mirrored from the bot.
function rng(seed) { let s = seed; return () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31; }
function simulate(name, drift, volHourly, seed) {
  const rand = rng(seed);
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 1.4;
  const symbols = ["EUR-USD.KRAKEN", "GBP-USD.KRAKEN", "AUD-USD.KRAKEN", "USD-CAD.KRAKEN", "USD-CHF.KRAKEN"];
  const series = {}; const pos = {};
  for (const s of symbols) { series[s] = [1.05]; pos[s] = 0; }
  let equity = 100000, peak = equity, maxDD = 0, dayStart = equity, halted = false;
  for (let h = 0; h < 24 * 12; h++) { // warmup + race, hourly steps
    for (const s of symbols) {
      const prev = series[s][series[s].length - 1];
      const shock = drift(s, h) + volHourly * gauss();
      series[s].push(prev * Math.exp(shock));
      if (h >= 24 * 7) equity += pos[s] * shock; // P&L on held notional
    }
    if (h < 24 * 7) continue;
    if (h % 24 === 0) { dayStart = equity; halted = false; }
    const dayRet = equity / dayStart - 1;
    if (dayRet <= -0.005) halted = true;
    const scale = halted ? 0 : dayRet >= 0.006 ? 0.4 : 1;
    if (h % 5 === 0) {
      const want = targets(equity, series, scale);
      for (const s of symbols) {
        const delta = want[s] - pos[s];
        if (Math.abs(delta) > 600) { equity -= Math.abs(delta) * 0.0001; pos[s] = want[s]; }
      }
    }
    peak = Math.max(peak, equity); maxDD = Math.max(maxDD, 1 - equity / peak);
  }
  const ret = equity / 100000 - 1;
  console.log(`sim ${name}: return=${(ret * 100).toFixed(3)}% maxDD=${(maxDD * 100).toFixed(3)}% final=${equity.toFixed(0)}`);
  check(`sim ${name} no ruin, DD<3%`, equity > 90000 && maxDD < 0.03);
  return ret;
}
simulate("steady trends", (s) => (s.startsWith("USD") ? -0.00006 : 0.00006), 0.0009, 42);
simulate("choppy sideways", () => 0, 0.0011, 7);
simulate("dollar spike", (s, h) => (h > 24 * 9 && h < 24 * 10 ? (s.startsWith("USD") ? 0.0005 : -0.0005) : 0), 0.0012, 99);
simulate("quiet holiday drift", (s) => (s.startsWith("USD") ? 0.00002 : -0.00002), 0.0006, 1234);

console.log(failures ? `${failures} FAILURES` : "all checks passed");
process.exit(failures ? 1 : 0);
