# Stocks Race 24h — V4-Centered z75

[![make.fun](https://make.fun/badge/stocks-race-24h-20261201-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261201-0400/HasanAsgap/stocks-race-24h-20261201-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261201-0400/HasanAsgap/stocks-race-24h-20261201-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261201-0400)

A tokenized-stock trading bot for the [make.fun Stocks Race 24h](https://make.fun/bounty/stocks-race-24h-20261201-0400) contest: it races a bot live for 24 hours on NVDAX, TSLAX, QQQX and SPYX (Raydium CLMM xStocks), starting from $1,000 USDC.

## Strategy: Dual-Tier Shielded Probe-Promote Dip-Runner

Buy a confirmed sharp pullback — a dip below the 75-bar mean, after a stabilizing up bar — start small with a 10% probe, promote once by +36% of equity after 4+ bars of confirmed bounce, then ride the trend with staged take-profits and a breakeven shield. Never chase breakouts, never rotate, never use fixed session hours.

- **Entry:** 75-bar z-score ≤ −1.20 with a 15-bar dip ≤ −28 bps and a 75-bar range ≥ 45 bps (main tier, 10% probe); or range 24–45 bps with dip ≤ −15 bps and z ≤ −1.30 (low-vol tier, 5% probe). A universal activity gate (≥ 45% of the last 74 bar pairs must change) filters flat ETFs without hardcoding any symbol name, and a dual crash shield (30-bar return < −90 bps, 90-bar return < −130 bps) blocks falling-knife entries.
- **Promotion:** a single scale-in (+36% normal / +18% low-vol of equity) once the probe is ≥ +26 bps, aged ≥ 4 bars, and the close is above the previous bar's close.
- **Exits:** probe stop −52 bps, promoted stop −80 bps; breakeven+ shield lifts the stop to +12 bps once peak profit reaches +36 bps; trailing stop for the runner (peak ≥ +85 bps and drawdown from peak ≥ 55 bps); stale-probe timeout (45 bars, < +5 bps) and long-dead timeout (190 bars, < +30 bps). Staged take-profit: TP1 +110 bps sells 30%, TP2 +185 bps sells 35%.
- **Risk:** at ≥ 120 bps portfolio drawdown from the equity peak, new buys and promotions shrink to 55%; one position never exceeds 49.5% of equity; no new positions in the last 45 minutes of the window; 12-bar cooldown after a full close.
- **Determinism:** exact integer math (BigInt) for all money; floating point only for statistical ratios. No clock, no environment, no randomness — two runs produce byte-identical replies.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript), written from scratch.
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's official replay shim (never edited).
- `LICENSE` — MIT.

## Local grade (dev window, `grade-local --driver process`)

- Status: **finished**, valid: **true**; `l1.reproduced`: **true** (two runs byte-identical); `constraints.compliant`: **true**; `contamination.no_future_bars`: **true**.
- Net PnL: **+12.13 USDC** (+1.21%); 2x-fee PnL: **+6.23 USDC**; trades: **33**; max drawdown: **0.62%**; rejected: **0**; fees: 5.89 USDC.
- Profit from two assets: NVDAX +6.94 USDC (19 trades), TSLAX +5.19 USDC (14 trades); QQQX and SPYX 0 trades (filtered as flat by the universal activity gate).
- First half (bars 0–720, hourly blocks 0–11): **+1.86 USDC**; second half (720–1440, blocks 12–23): **+10.26 USDC** — both positive.
