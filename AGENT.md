# AGENT.md — steady-lantern-forex-week

Entry for make.fun bounty `predicted-forex-week-01`: a live forex bot on
predicted.gg across five forex trading days, scored by MPPM(gamma=10).

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to
  `/output/PREDICTED.json`. Offline, no secrets.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the fresh
  predicted.gg agent (resting BTC-USD limit order, never fills).
- `node/bot.mjs` — the live bot (hourly EMA trend, vol-scaled sizing,
  circuit breaker, scheduled flats). Runs on the entrant's machine with
  `CT_API_KEY` and `RACE_COMMIT8` in the environment; every order is
  tagged `mf1.<commit8>.<n>` and only `asset_class: "fx"` is traded.
- `node/bind.mjs` — writes `PREDICTED.json` from the signed bind receipt.
- `node/sim.mjs` — offline unit checks + synthetic walk-forward.

Never commit API keys or secrets. The repository is frozen once the
submitted commit is chosen, because order tags carry its first 8 hex.
