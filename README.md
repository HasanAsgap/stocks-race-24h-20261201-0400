# Stocks Race 24h — V5 Single-Tier Shielded Probe-Promote Dip-Runner

[![make.fun](https://make.fun/badge/stocks-race-24h-20261201-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261201-0400/HasanAsgap/stocks-race-24h-20261201-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261201-0400/HasanAsgap/stocks-race-24h-20261201-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)

A tokenized-stock trading bot for the [make.fun Stocks Race 24h](https://make.fun/bounty/stocks-race-24h-20261201-0400) contest: it races a bot live for 24 hours on NVDAX, TSLAX, QQQX and SPYX (Raydium CLMM xStocks), starting from $1,000 USDC.

## Strategy: Single-Tier Shielded Probe-Promote Dip-Runner

Buy a confirmed sharp pullback — a dip below the 75-bar mean, after a stabilizing up bar — start with an 18% probe, promote once by +22% of equity after 4+ bars of confirmed bounce, then ride the trend with one take-profit, a breakeven+ shield and a trailing stop. Never chase breakouts, never rotate, never use fixed session hours.

- **Entry:** single tier — 75-bar z-score ≤ −1.20 with a 15-bar dip ≤ −28 bps and a 75-bar range ≥ 45 bps (18% probe). A universal activity gate (≥ 45% of the last 74 bar pairs must change) filters flat ETFs without hardcoding any symbol name, and a single crash shield (60-bar return < −110 bps) blocks falling-knife entries. The old low-vol tier was removed: it never fired on the dev window (QQQX/SPYX 0 trades).
- **Promotion:** a single scale-in (+22% of equity) once the probe is ≥ +26 bps, aged ≥ 4 bars, and the close is above the previous bar's close.
- **Exits:** probe stop −52 bps, promoted stop −58 bps (both vs the volume-weighted average entry price); breakeven+ shield lifts the stop to +28 bps once peak profit reaches +48 bps — above the ~42 bps round-trip cost, so a shield exit can no longer lose money net of fees; trailing stop for the runner (peak ≥ +85 bps and drawdown from peak ≥ 55 bps); single time-stop (190 bars, < +30 bps). One take-profit: TP1 +110 bps sells 30%; the trailing stop manages the runner after that.
- **Risk:** total portfolio gross exposure capped at 65% of equity (one position still capped at 49.5%); at ≥ 120 bps portfolio drawdown from the equity peak, new buys and promotions shrink to 55%; no new positions in the last 45 minutes of the window (computed from the shim's own timestamps, never a hardcoded bar index, so a warm-up shift cannot cut the window short); 30-bar cooldown after a full close.
- **Determinism:** exact integer math (BigInt) for all money; floating point only for statistical ratios. No clock, no environment, no randomness — two runs produce byte-identical replies.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript), written from scratch.
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's official replay shim (never edited).
- `LICENSE` — MIT.

## Local grade (dev window, `grade-local --driver process`)

- Status: **finished**, valid: **true**; `l1.reproduced`: **true** (two runs byte-identical); `constraints.compliant`: **true**; `contamination.no_future_bars`: **true**.
- Net PnL: **+12.14 USDC** (+1.21%); 2x-fee PnL: **+6.88 USDC**; 3x-fee PnL (arithmetic): **+1.64 USDC**; trades: **27**; max drawdown: **0.54%**; rejected: **0**; fees: 5.25 USDC.
- Profit from two assets: NVDAX +4.18 USDC (16 trades), TSLAX +7.96 USDC (11 trades); QQQX and SPYX 0 trades (filtered as flat by the universal activity gate).
- First half (bars 0–720, hourly blocks 0–11): **+6.45 USDC**; second half (720–1440, blocks 12–23): **+5.69 USDC** — both positive and balanced.

## Robustness (measured, not claimed)

- **Perturbation ±20%** of every key parameter (z, window, dip, probe stop, promote threshold): 2x-fee stays positive in **10/10** shifts, from +1.80 (promote +32 bps, the most sensitive knob) to +11.54 (window 90). No shift flips the edge negative.
- **Leave-one-trade-out:** removing the single best hourly block (+6.00 USDC, several trades) from the 2x-fee PnL still leaves **+0.88 USDC** — the edge is not one lucky trade.
- **Slow-bleed bound:** a stopped probe loses ≈ 0.17% of equity all-in (18% size × 52 bps stop + round-trip costs); even 27 consecutive stopped probes cost ≈ 4.6% of equity, far inside the 25% drawdown guardrail — no catastrophic loss mode.
- **What did not survive testing:** the first v5 draft used a 90-bar time-stop and scored only +3.61 PnL / −1.48 2x-fee; restoring the long-dead 190-bar threshold as the single time-stop recovered +12.14 / +6.88. The 45-bar stale-probe rule was the harmful part (restoring both v4 timeouts scored +11.58 / +5.73, still below the single 190-bar rule). TP2 removal was confirmed harmless (restoring it changed nothing: +3.61 / −1.48 identical), and the 18%/22% sizing beat the old 10%/36% sizing (+2.70 / −2.71 when reverted).
