# Stocks Race 24h — V6 Fixed Dip-Runner + Selective Trend Continuation

[![make.fun](https://make.fun/badge/stocks-race-24h-20261201-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261201-0400/HasanAsgap/stocks-race-24h-20261201-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261201-0400/HasanAsgap/stocks-race-24h-20261201-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)

A tokenized-stock trading bot for the [make.fun Stocks Race 24h](https://make.fun/bounty/stocks-race-24h-20261201-0400) contest: it races a bot live for 24 hours on NVDAX, TSLAX, QQQX and SPYX (Raydium CLMM xStocks), starting from $1,000 USDC.

## Strategy: Fixed Dip-Runner + Selective Trend Continuation

Buy a confirmed sharp pullback — a dip below the 75-bar mean, after a stabilizing up bar — start with an 18% probe, promote once by +22% of equity after 4+ bars of confirmed bounce, then ride the trend with one take-profit, a breakeven+ shield and a trailing stop. Never chase breakouts, never rotate, never use fixed session hours. A second, smaller entry (10%) rides a selective trend continuation: price above a 75-bar mean that is rising ≥ 10 bps over 30 bars, after a small −12..−5 bps pullback from the 15-bar high — so the bot is not starved on a grind-up day where a −28 bps dip never occurs.

- **Entry (dip):** 75-bar z-score ≤ −1.20 with a 15-bar dip ≤ −28 bps and a 75-bar range ≥ 45 bps (18% probe). A universal activity gate (≥ 45% of the last 74 bar pairs must change) filters flat ETFs without hardcoding any symbol name, and a single crash shield (close > 110 bps below the highest close of the last 60 bars) blocks falling-knife entries.
- **Entry (continuation):** 10% probe when the price holds above a rising 75-bar mean (mean up ≥ 10 bps over 30 bars), the dip from the 15-bar high is −12..−5 bps, and z ≤ +1.2.
- **Promotion:** a single scale-in (+22% of equity) once the probe is ≥ +16 bps vs the cost-based average entry, aged ≥ 4 bars, and the close is above the previous bar's close.
- **Exits:** one hard stop −62 bps (probe and promoted alike); breakeven+ shield lifts the stop to +18 bps above the cost-based average entry once peak profit reaches +38 bps (the stop level sits above the buy fee already paid, so the trigger itself is honest — a fast gap-down through it can still lose a little, see VALIDASI-v6.md); trailing stop for the runner (peak ≥ +75 bps and drawdown from peak ≥ 55 bps); single time-stop (190 bars, < +20 bps); 30-bar cooldown after a full close. One take-profit: TP1 +100 bps sells 30%; the trailing stop manages the runner after that.
- **Risk:** total portfolio gross exposure capped at 65% of equity, tracked intra-batch so the cap cannot leak (one position still capped at 49.5%); at ≥ 120 bps portfolio drawdown from the equity peak, new buys and promotions shrink to 55%; no new positions in the last 45 minutes of the window (computed from the shim's own timestamps, never a hardcoded bar index, so a warm-up shift cannot cut the window short).
- **Determinism:** exact integer math (BigInt) for all money; floating point only for statistical ratios. No clock, no environment, no randomness — two runs produce byte-identical replies.

## What changed in v6 (vs v5, commit c12f6ef)

1. **Gross exposure cap fixed:** buys decided earlier in the same batch now count against the 65% cap at once (`batchExposure`); v5 re-read the harness account each time, so the cap could leak to 100% intra-batch.
2. **One order per symbol per batch:** a promotion buy is followed by `continue`, so a BUY and a SELL for the same symbol can never share a batch (v5 could emit both).
3. **One average-entry basis:** the probe now uses the same cost-based average entry as the promotion (`acct.cost × scaleFactor from hello / qty`); v5 used the raw fill price for probes, ~10 bps lower, which made its "breakeven" shield lose money. All runPnl thresholds are v5's values minus 10 bps, so the trigger price levels are unchanged — a basis change, not a re-tune.
4. **Crash shield fixed:** drawdown from the 60-bar high (> 110 bps blocks entry), not a point-to-point 60-bar return.
5. **Full exits use 450 bps max slippage** (v5: 150) so a stop is never refused on a gap-down bar.
6. **`windowEndMs` fixed:** `first_close_ms + (warmupBars + 1440 − 1) × BAR_MS` (v5 was one minute late).
7. **New:** selective 10% trend-continuation entry (see above); the magic number 15 is the named constant `DIP_BARS`; the hardcoded `1000000000n` scale is the scale factor from hello; every comment number now matches its constant.
8. **Kept deliberately:** the 190-bar time-stop and the portfolio-drawdown defence — removing them leaves dev replies byte-identical but worsened adverse OOS scenarios (inverted −18.73 → −21.24, reversed −18.07 → −21.62, chop −9.30 → −12.78), so they stay as tail protection.

## Local grade (dev window, `grade-local --driver process --worktree`)

- Status: **finished**; `l1.reproduced`: **true** (two runs byte-identical); guardrails met; `contamination.no_future_bars`: **true**.
- Net PnL: **+16.30 USDC** (+1.63%); 2x-fee PnL: **+10.53 USDC**; 3x-fee PnL (true action-log replay): **+4.76 USDC**; trades: **30**; max drawdown: **0.54%**; rejected: **0**; fees: 5.76 USDC; win rate 0.75; Sharpe 0.0499.
- Profit from two assets: NVDAX +9.82 USDC (22 trades), TSLAX +6.48 USDC (8 trades); QQQX and SPYX 0 trades (filtered as flat by the universal activity gate).
- First half (bars 0–720): **+4.98 USDC**; second half (720–1440): **+11.32 USDC** — both positive.
- Bootstrap 90% interval over per-symbol PnL: **[0, 29.47]** — the lower bound is 0, not > 0, because only 2 of 4 symbols trade (structural, see VALIDASI-v6.md).

## Robustness (measured, not claimed)

- **Perturbation ±20%** of every key parameter (z, window, promote threshold, probe stop, grind-dip window): 2x-fee stays positive in **10/10** shifts, from +3.98 (probe stop −50 bps, the most sensitive knob) to +10.63 (promote +13 bps). No shift flips the edge negative.
- **Out-of-sample matrix** (engine-direct, log-return transforms + 10-seed Monte Carlo; full table in VALIDASI-v6.md): dev gates met (PnL +16.30 ≥ +15, 2x-fee +10.53 ≥ +10); drift +3% +15.46 (below the +25–35 target); guardrails pass at vol 0.7x (27 trades), vol 0.85x (31), bleed/chop/strong-up 10/10 — but **fail at vol 0.5x (14 trades) and in a pure grind-up (0 trades)**. Adverse scenarios are honestly negative and outside the judge's targets: detrended −8.74, inverted −18.73, reversed −18.07, drift −3% −14.95, slow-bleed −14.58, chop −9.30. The bot is a dip-runner, not a trend-follower, and it shows.
- **What did not survive testing:** a wholesale regime-adaptive rebuild (dev −21.05 — 17 of 22 exits were regime flips liquidating at a loss); regime-gate-for-entries-only (+3.66); volatility-normalised entry gates (+3.42 — the extra entries are too small in absolute terms to cover the ~42 bps round-trip cost); loose continuation entries (+8.58 with worse adverse PnL). Details in VALIDASI-v6.md.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript), written from scratch.
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's official replay shim (never edited).
- `LICENSE` — MIT.
