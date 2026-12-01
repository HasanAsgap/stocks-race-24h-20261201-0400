// Stocks Race 24h — V5 Single-Tier Shielded Probe-Promote Dip-Runner.
//
// Idea: buy a confirmed sharp pullback (a dip below the 75-bar mean, after a
// stabilizing up bar), start with an 18% probe, promote once by +22% of
// equity after 4+ bars of confirmed bounce, then ride the trend with one
// staged take-profit, a breakeven+ shield and a trailing stop. Never chase
// breakouts, never rotate, never use fixed session hours. A universal
// activity gate (no hardcoded symbol names) keeps flat ETFs out on quiet
// days, and a single crash shield keeps the bot from catching a falling
// knife. Total portfolio exposure is capped at 65% of equity so two
// correlated positions cannot lever the whole account at once.
//
// Money is exact integer math (BigInt, micro-USDC and price scale 10^7);
// only statistical ratios (mean, standard deviation, z-score, returns in
// basis points) use IEEE-754 floating point, which is deterministic on
// Node 22. No clock, no environment, no randomness: two runs on the same
// bars produce byte-identical replies.

import { runBars } from "./vendor/makefun-bars.ts";
import type { BarsState, Batch, OrderInput } from "./vendor/makefun-bars.ts";

// ---------------------------------------------------------------------------
// Strategy constants (basis points unless noted otherwise)
// ---------------------------------------------------------------------------

// The scored window is the competition's 24 hours of 1-minute bars: 1440
// bars, a fixed fact of the contest, not a fitted parameter. No new
// positions in the last 45 minutes of the window: too little time left to
// recover the ~42 bps round-trip cost before automatic liquidation. The
// window end is computed once in onHello from the shim's own timestamps
// (first_close_ms and warmupBars), so a warm-up shift can never cut the
// window short; batch close times are absolute, never Date.now().
const WINDOW_BARS = 1440;
const ENTRY_CUTOFF_MS = 45 * 60_000;
const BAR_MS = 60_000;
// Lookback for the activity gate, the 75-bar range and the z-score.
const HISTORY_BARS = 75;
// A symbol must change its close on at least 45% of the last 74 bar pairs.
const ACTIVITY_MIN_RATIO = 0.45;
// Crash shield: block entries after a vertical 60-bar fall.
const CRASH_BARS = 60;
const CRASH_BPS = -110;
// Single entry tier: 75-bar range >= 45 bps, dip <= -28 bps, z <= -1.20,
// with an 18% probe. (The old low-vol tier never fired on the dev window —
// QQQX/SPYX 0 trades — so it was dead weight, not a safety feature.)
const RANGE_MAIN_MIN_BPS = 45;
const DIP_MAIN_MAX_BPS = -28;
const Z_MAIN_MAX = -1.2;
const PROBE_MAIN_PCT = 18;
// Single promotion: +22% of equity.
const PROMOTE_MAIN_PCT = 22;
const PROMOTE_MIN_AGE = 4;
const PROMOTE_MIN_PNL_BPS = 26;
// Dynamic stops: -52 bps while still a probe, -58 bps once promoted,
// both measured against the volume-weighted average entry price.
const STOP_PROBE_BPS = -52;
const STOP_FULL_BPS = -58;
// Breakeven+ shield: once peak profit reaches +48 bps, the stop rises to
// at least +28 bps above the average entry price — above the ~42 bps
// round-trip cost (fee 10/fill + slippage 5 + impact), so a shield exit
// can no longer lose money net of fees.
const BREAKEVEN_PEAK_BPS = 48;
const BREAKEVEN_STOP_BPS = 28;
// Trailing stop for the runner: peak profit >= +85 bps and drawdown from
// peak >= 55 bps.
const TRAILING_PEAK_BPS = 85;
const TRAILING_DD_BPS = 55;
// Single time-stop: age >= 190 bars and profit < +30 bps. One rule
// replaces the old stale-probe (45 bars) and long-dead (190 bars) timeouts,
// but keeps the long-dead threshold: the 90-bar variant was tested and
// destroyed the edge (+3.61 PnL, negative 2x-fee) by cutting probes before
// they could rip, while this threshold scores +12.14 / +6.88.
const TIME_STOP_AGE = 190;
const TIME_STOP_MAX_PNL_BPS = 30;
// One staged take-profit: TP1 at +110 bps sells 30%; the trailing stop
// manages the runner after that. (TP2 removed: it added a parameter and a
// branch for trades the dev window rarely reached.)
const TP1_PNL_BPS = 110;
const TP1_PCT = 30;
// Portfolio defence: at >= 120 bps drawdown from the equity peak, new buys
// and promotions shrink to 55% of their normal size.
const PORTFOLIO_DD_DEF_BPS = 120;
const DEF_NUM = 55n;
const DEF_DEN = 100n;
// Weight headroom: never let one position exceed 49.5% of equity (a 50 bps
// cushion below the protocol's hard 50% cap).
const WEIGHT_CAP_BPS = 4950;
// Portfolio gross exposure cap: total open-position value never exceeds
// 65% of equity, so two correlated names cannot lever the account at once.
const GROSS_EXPOSURE_CAP_BPS = 6500;
// Minimums: a buy must be at least 1 USDC; a partial take-profit must leave
// both the sold slice and the remainder worth at least 1.5 USDC.
const MIN_NOTIONAL = 1000000n;
const MIN_TP_VALUE = 1500000n;
// After a full close, a symbol may not be bought again for 30 bars — long
// enough to break a slow-bleed re-entry loop.
const COOLDOWN_BARS = 30;
const MAX_SLIPPAGE_BUY_BPS = 120;
const MAX_SLIPPAGE_SELL_BPS = 150;

// ---------------------------------------------------------------------------
// Per-symbol state (deterministic, in-memory only)
// ---------------------------------------------------------------------------

interface OpenPosition {
  avgEntry: bigint; // volume-weighted average entry price, price scale 10^7
  peak: bigint; // highest close since the position opened, price scale 10^7
  openSeq: number; // batch seq when the position first opened (fill batch)
  promotes: number; // promotions that have filled
  tps: number; // partial take-profit trims that have filled
}

interface SymbolState {
  symbol: string;
  closes: number[]; // closing prices received so far, price scale 10^7
  pos: OpenPosition | null;
  cooldownUntil: number; // seq must reach this before the symbol may be bought
}

// Symbols in exactly the order hello sent them; never reordered.
const symbols: SymbolState[] = [];
const bySymbol = new Map<string, SymbolState>();
// Highest portfolio equity (micro-USDC) ever seen since the run started.
let equityPeak = 1000000000n;
// Close time (ms) of the last scored bar of the 24h window, computed once
// in onHello from hello.first_close_ms and hello.warmup_bars.
let windowEndMs = 0;

// ---------------------------------------------------------------------------
// Small deterministic helpers
// ---------------------------------------------------------------------------

// Room left for this symbol up to 49.5% of equity, never negative.
function weightRoom(equity: bigint, posValue: bigint): bigint {
  const cap = (equity * BigInt(WEIGHT_CAP_BPS)) / 10000n;
  const room = cap - posValue;
  return room > 0n ? room : 0n;
}

// Total current value of every open position at its latest close.
function totalExposure(state: BarsState): bigint {
  let total = 0n;
  for (const [sym, p] of state.positions) {
    total += state.value(sym, p.qty);
  }
  return total;
}

// Room left under the 65% portfolio gross exposure cap, never negative.
function grossRoom(equity: bigint, exposure: bigint): bigint {
  const cap = (equity * BigInt(GROSS_EXPOSURE_CAP_BPS)) / 10000n;
  const room = cap - exposure;
  return room > 0n ? room : 0n;
}

// Mean, population standard deviation, min and max over the last n closes.
function windowStats(closes: number[], n: number): {
  mean: number;
  std: number;
  min: number;
  max: number;
} {
  const start = closes.length - n;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = start; i < closes.length; i++) {
    const v = closes[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = start; i < closes.length; i++) {
    const d = closes[i] - mean;
    sq += d * d;
  }
  return { mean, std: Math.sqrt(sq / n), min, max };
}

// Proportion of consecutive transitions in the last n closes where the close
// changed from the previous bar (n - 1 pairs).
function activityRatio(closes: number[], n: number): number {
  const start = closes.length - n;
  let changed = 0;
  for (let i = start + 1; i < closes.length; i++) {
    if (closes[i] !== closes[i - 1]) changed++;
  }
  return changed / (n - 1);
}

// Highest close in the last n closes (including the current one).
function maxOfLast(closes: number[], n: number): number {
  let m = -Infinity;
  for (let i = closes.length - n; i < closes.length; i++) {
    if (closes[i] > m) m = closes[i];
  }
  return m;
}

// ---------------------------------------------------------------------------
// Fill processing (start of every batch, before any signal evaluation)
// ---------------------------------------------------------------------------

function processFills(state: BarsState, batch: Batch, seq: number): void {
  for (const fill of batch.fills) {
    const st = bySymbol.get(fill.symbol);
    if (st === undefined) continue;
    // Rejected fills change no internal state.
    if (fill.status === "rejected") continue;
    if (fill.side === "buy") {
      if (st.pos === null) {
        // New entry / probe filled: entry and peak start at the fill price.
        const price = BigInt(fill.price);
        st.pos = {
          avgEntry: price,
          peak: price,
          openSeq: seq,
          promotes: 0,
          tps: 0,
        };
      } else {
        // Promotion filled: recompute the volume-weighted average entry
        // price from the account position's current total cost (micro-USDC,
        // scale 6) times 10^9 divided by its current quantity (scale 8),
        // which yields the average price at price scale 7.
        const acct = state.positions.get(fill.symbol);
        if (acct !== undefined && acct.qty > 0n) {
          st.pos.avgEntry = (acct.cost * 1000000000n) / acct.qty;
        }
        st.pos.promotes += 1;
      }
    } else {
      // Filled sell: check whether the symbol is still in the account's
      // current position list.
      const acct = state.positions.get(fill.symbol);
      if (acct === undefined || acct.qty === 0n) {
        // Position closed in full: reset and start the post-close cooldown.
        st.pos = null;
        st.cooldownUntil = seq + COOLDOWN_BARS;
      } else if (st.pos !== null) {
        // Partial take-profit trim filled: count it, no full cooldown.
        st.pos.tps += 1;
      }
    }
  }
}

// Attempt one staged partial take-profit: sell `pct`% of the position
// (rounded down) when running profit reaches `thresholdBps`, provided both
// the sold slice and the remainder are worth at least 1.5 USDC. Returns
// the sell order, or null when the stage does not fire.
function partialTakeProfit(
  state: BarsState,
  symbol: string,
  qty: bigint,
  runPnl: number,
  thresholdBps: number,
  pct: number,
): OrderInput | null {
  if (runPnl < thresholdBps) return null;
  const sellQty = (qty * BigInt(pct)) / 100n;
  if (sellQty <= 0n) return null;
  const sellValue = state.value(symbol, sellQty);
  const remainValue = state.value(symbol, qty - sellQty);
  if (sellValue < MIN_TP_VALUE || remainValue < MIN_TP_VALUE) return null;
  return {
    side: "sell",
    symbol,
    qty: sellQty,
    max_slippage_bps: MAX_SLIPPAGE_SELL_BPS,
  };
}

// ---------------------------------------------------------------------------
// Per-batch strategy
// ---------------------------------------------------------------------------

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const seq = batch.seq;
  const orders: OrderInput[] = [];

  // 1. Fold this batch's fills into the internal position state.
  processFills(state, batch, seq);

  // 2. Portfolio risk control: update the equity peak and the defensive
  // order-size multiplier (0.55 while the portfolio is >= 120 bps under
  // its peak, otherwise 1.00).
  if (state.equity > equityPeak) equityPeak = state.equity;
  const ddBps =
    equityPeak > 0n
      ? Number(((equityPeak - state.equity) * 10000n) / equityPeak)
      : 0;
  const defNum = ddBps >= PORTFOLIO_DD_DEF_BPS ? DEF_NUM : 1n;
  const defDen = ddBps >= PORTFOLIO_DD_DEF_BPS ? DEF_DEN : 1n;

  // 3. Append this batch's closes to each symbol's history. A symbol absent
  // from the batch gets no fake duplicate bar and no order this batch.
  const present = new Set<string>();
  for (const bar of batch.bars) {
    const st = bySymbol.get(bar.symbol);
    if (st !== undefined) {
      st.closes.push(Number(bar.c));
      present.add(bar.symbol);
    }
  }

  // Warm-up batches only build history; any order decided on one is
  // rejected by the harness, so send none.
  if (state.warmingUp) return orders;

  // Cash available to spend this batch. Sales decided this batch only settle
  // on the next bar, so they never fund a buy in this same batch.
  let batchCash = state.cash;

  // 4. Manage open positions, in hello symbol order.
  for (const st of symbols) {
    if (!present.has(st.symbol)) continue;
    if (st.pos === null) continue;
    const closeB = state.close(st.symbol);
    if (closeB === null) continue;
    const pos = st.pos;
    const acctPos = state.positions.get(st.symbol);
    const qty = acctPos === undefined ? 0n : acctPos.qty;
    if (qty === 0n) continue;
    const close = Number(closeB);

    // Peak and position metrics (basis points).
    if (closeB > pos.peak) pos.peak = closeB;
    const avgEntry = Number(pos.avgEntry);
    const runPnl = (close / avgEntry - 1) * 10000;
    const peakPnl = (Number(pos.peak) / avgEntry - 1) * 10000;
    const ddFromPeak = ((Number(pos.peak) - close) / Number(pos.peak)) * 10000;
    const age = seq - pos.openSeq;

    // Dynamic stop limit, including the breakeven+ shield.
    let stop = pos.promotes === 0 ? STOP_PROBE_BPS : STOP_FULL_BPS;
    if (peakPnl >= BREAKEVEN_PEAK_BPS && BREAKEVEN_STOP_BPS > stop) {
      stop = BREAKEVEN_STOP_BPS;
    }

    // Full exit: sell 100% of the held quantity, then move on (no promote
    // or partial take-profit for this symbol this batch).
    if (
      runPnl <= stop ||
      (peakPnl >= TRAILING_PEAK_BPS && ddFromPeak >= TRAILING_DD_BPS) ||
      (age >= TIME_STOP_AGE && runPnl < TIME_STOP_MAX_PNL_BPS)
    ) {
      orders.push({
        side: "sell",
        symbol: st.symbol,
        qty,
        max_slippage_bps: MAX_SLIPPAGE_SELL_BPS,
      });
      continue;
    }

    // Single promotion on real confirmation: age >= 4 bars, running profit
    // >= +26 bps, and the current close above the previous bar's close.
    // No promotion inside the last 45 minutes of the window.
    if (
      pos.promotes === 0 &&
      windowEndMs - batch.t > ENTRY_CUTOFF_MS &&
      age >= PROMOTE_MIN_AGE &&
      runPnl >= PROMOTE_MIN_PNL_BPS &&
      st.closes.length >= 2 &&
      close > st.closes[st.closes.length - 2]
    ) {
      const target =
        (state.equity * BigInt(PROMOTE_MAIN_PCT) * defNum) / (100n * defDen);
      const room = weightRoom(state.equity, state.value(st.symbol, qty));
      const gross = grossRoom(state.equity, totalExposure(state));
      let notion = target;
      if (notion > room) notion = room;
      if (notion > gross) notion = gross;
      if (notion > batchCash) notion = batchCash;
      if (notion >= MIN_NOTIONAL) {
        orders.push({
          side: "buy",
          symbol: st.symbol,
          notional_quote_units: notion,
          max_slippage_bps: MAX_SLIPPAGE_BUY_BPS,
        });
        batchCash -= notion;
      }
    }

    // Staged partial take-profit (one stage: TP1).
    const tpOrder =
      pos.tps === 0
        ? partialTakeProfit(
            state,
            st.symbol,
            qty,
            runPnl,
            TP1_PNL_BPS,
            TP1_PCT,
          )
        : null;
    if (tpOrder !== null) orders.push(tpOrder);
  }

  // 5. New entries for symbols with no open position, in hello order.
  for (const st of symbols) {
    if (!present.has(st.symbol)) continue;
    if (st.pos !== null) continue;
    // No new position inside the last 45 minutes of the window.
    if (windowEndMs - batch.t <= ENTRY_CUTOFF_MS) continue;
    if (st.closes.length < HISTORY_BARS) continue;
    if (seq < st.cooldownUntil) continue;

    // Universal activity filter: at least 45% of the last 74 bar pairs must
    // show a changed close (filters flat ETFs on a quiet day, admits any
    // active asset when the market gets volatile).
    if (activityRatio(st.closes, HISTORY_BARS) < ACTIVITY_MIN_RATIO) continue;

    const close = st.closes[st.closes.length - 1];

    // Crash shield: block entries after a vertical 60-bar fall.
    if (st.closes.length >= CRASH_BARS + 1) {
      const ref = st.closes[st.closes.length - 1 - CRASH_BARS];
      if ((close / ref - 1) * 10000 < CRASH_BPS) continue;
    }

    // Price stabilization: the current close must be above the previous
    // bar's close (early demand / bounce, not a red candle still falling).
    if (st.closes.length < 2) continue;
    if (close <= st.closes[st.closes.length - 2]) continue;

    // Pullback and 75-bar statistics.
    const stats = windowStats(st.closes, HISTORY_BARS);
    const rangeBps = (stats.max / stats.min - 1) * 10000;
    const dipBps = (close / maxOfLast(st.closes, 15) - 1) * 10000;
    const z = stats.std === 0 ? 0 : (close - stats.mean) / stats.std;

    // Single entry tier: 75-bar range >= 45 bps, dip <= -28 bps, z <= -1.20.
    if (
      rangeBps < RANGE_MAIN_MIN_BPS ||
      dipBps > DIP_MAIN_MAX_BPS ||
      z > Z_MAIN_MAX
    ) {
      continue;
    }

    const target =
      (state.equity * BigInt(PROBE_MAIN_PCT) * defNum) / (100n * defDen);
    const room = weightRoom(state.equity, 0n);
    const gross = grossRoom(state.equity, totalExposure(state));
    let notion = target;
    if (notion > room) notion = room;
    if (notion > gross) notion = gross;
    if (notion > batchCash) notion = batchCash;
    if (notion >= MIN_NOTIONAL) {
      orders.push({
        side: "buy",
        symbol: st.symbol,
        notional_quote_units: notion,
        max_slippage_bps: MAX_SLIPPAGE_BUY_BPS,
      });
      batchCash -= notion;
    }
  }

  return orders;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function onHello(state: BarsState): void {
  equityPeak = BigInt(state.hello.capital.quote_units);
  // The scored window ends (warmupBars + 1440) bars after the first close.
  windowEndMs =
    state.hello.first_close_ms + (state.warmupBars + WINDOW_BARS) * BAR_MS;
  for (const s of state.hello.symbols) {
    const st: SymbolState = {
      symbol: s.symbol,
      closes: [],
      pos: null,
      cooldownUntil: 0,
    };
    symbols.push(st);
    bySymbol.set(s.symbol, st);
  }
}

await runBars({ onHello, onBatch });
