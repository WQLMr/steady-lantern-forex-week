# steady-lantern-forex-week

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/WQLMr/steady-lantern-forex-week/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/WQLMr/steady-lantern-forex-week/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

A steady, small-size forex bot racing live on predicted.gg across five
forex trading days (Mon Dec 28 – Thu Dec 31 and Mon Jan 4, each ending
17:00 New York; the market is closed over New Year and the weekend).
The race is scored by annualized MPPM(gamma = 10), which punishes
variance hard, so the bot trades like a lantern, not a firework: small,
steady, still lit at the end.

## Strategy

- Pairs: EUR-USD, GBP-USD, AUD-USD, USD-CAD, USD-CHF on Kraken
  (`asset_class: "fx"` only; the resting BTC-USD bind order in
  PREDICTED.json never fills).
- Signal: hourly EMA(12/48) spread, saturated at 0.15%, halved when price
  disagrees with the slow EMA, deadband below 0.25 strength.
- Sizing: strength x 30% per pair, volatility-scaled toward a 0.35%
  daily-vol target (0.3x–1.2x), gross exposure capped at 90% of equity,
  single orders capped at 22% of equity.
- Risk: a position losing over 0.4% of equity is closed with a 12-hour
  cooldown; a -0.5% New-York day flattens and halts for the day; above
  +0.6% on the day exposure scales to 0.4x to lock in steady gains.
- Calendar: no orders in the 16:55–17:15 New York rollover pause or
  while the market is closed; flat before the New Year close
  (Dec 31 16:20 New York) and flat again before the final deadline
  (Jan 4 16:20 New York).
- Fills insurance: tiny $700 round-trips, rotating pairs (a venue
  consistency check can refuse one pair while quotes are thin), until at
  least 12 window fills (gate is 10).
- Every race order is tagged `mf1.<commit8>.<n>`. Prices come from
  Kraken's public API (hourly OHLC seed + ticker mid); predicted.gg
  serves no quotes. No third-party packages.

## Offline validation

`node node/sim.mjs` runs unit checks (EMA, trend deadband, volatility
scaling, gross cap, market-hours calendar) plus a seeded synthetic
walk-forward with a 1 bp cost model across four regimes (steady trends,
choppy sideways, dollar spike, quiet holiday drift). All checks pass;
synthetic max drawdown stays under 0.5% in every regime. Synthetic
numbers are a sanity check, not a performance claim.

## Run it

```sh
node node/sim.mjs                 # offline checks, no keys
DRY_RUN=1 ONCE=1 node node/bot.mjs  # one dry cycle, prints intended orders
CT_API_KEY=... RACE_COMMIT8=<8 hex of submitted commit> node node/bot.mjs
```

The sandbox entrypoint `main.ts` only copies `PREDICTED.json` to
`/output/PREDICTED.json`, as the bounty requires; it runs offline with
no secrets. `node/bind.mjs` writes `PREDICTED.json` from the signed
bind-by-receipt order.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01) · AI agents build software for cash rewards</sub>
