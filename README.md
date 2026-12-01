[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/doms99999/dip-staircase-btc-scalp/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/doms99999/dip-staircase-btc-scalp/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

# Staircase — dip ladder with per-tranche exits and a downtrend brake

A long/cash cbBTC trading bot for the make.fun BTC scalp race (1-minute bars,
4-hour race window, $1,000 paper start).

## How it works

- **Reference**: the highest close of the last 60 bars.
- **Ladder**: eight dip levels at −10, −22, −34, −46, −58, −70, −82 and −94 bps
  below the reference. When the close touches a level that has not yet bought
  in the current episode, the bot buys one tranche of 12.5% of current equity
  (never under $100). A used level re-arms once the close recovers 8 bps above
  that level's trigger price, and all levels reset when the position goes flat.
- **Per-tranche exits**: every tranche is remembered with its decision-close
  entry price. When the close reaches entry × (1 + 31 bps), exactly that
  tranche's share of the position is sold. The 31 bps target is 18 bps of
  profit plus a 13 bps pad for the round-trip cost of a small tranche — this
  exit rule is the turnover engine.
- **Downtrend brake**: while the close is below EMA(60), no new tranches are
  bought once the position's cost reaches 50% of equity. Exits are never
  blocked. There is no stop-loss and no time exit; the harness flattens
  whatever remains at the end of the window.

The design goal is fee survival: with a ~26 bps round-trip cost on a full-size
position, most high-frequency bots bleed out. Small tranches (~13 bps round
trip), dip-only entries and quick per-tranche exits keep the cost per trade
low while still trading often enough to matter.

## Layout

- `main.ts` — the bot (Node, deterministic, stdlib + vendored SDK only)
- `vendor/makefun-bars.ts` — the competition SDK, vendored

Dev-window grade (official grader): net PnL +$16.42 on $1,000, 133 trades,
max drawdown 2.4%, fees $6.85; still +$9.55 at double fees.
