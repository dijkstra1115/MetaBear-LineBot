// EMA, MACD (studies.js) and the shared Smart Money Concepts rules (smc.js) the lab draws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EMA_DEFAULTS, ema, macd, parsePeriods } from "../public/lab/orderflow/studies.js";
import { runSmc } from "../public/lab/orderflow/smc.js";
import { runSmc as trackRecordSmc } from "../scripts/track-record/smc.mjs";

const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

test("EMA matches the textbook 10-day example", () => {
  // StockCharts' EMA example: 10-period SMA seed 22.22, then 22.21 … 23.34 (rounded to cents).
  const prices = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05, 23.75, 23.83, 23.95, 23.63];
  const out = ema(prices, 10);
  assert.deepEqual(out.slice(0, 9), new Array(9).fill(null));
  const want = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8, 22.97, 23.13, 23.28, 23.34];
  assert.deepEqual(out.slice(9).map((v) => Math.round(v * 100) / 100), want);
});

test("EMA follows alpha = 2 / (n + 1) from an SMA seed and skips missing values", () => {
  const out = ema([2, 4, 6, 8, 3], 3);
  assert.deepEqual(out.slice(0, 2), [null, null]);
  assert.equal(out[2], 4); // (2 + 4 + 6) / 3
  assert.equal(out[3], 0.5 * 8 + 0.5 * 4);
  assert.equal(out[4], 0.5 * 3 + 0.5 * 6);
  const gappy = ema([null, 2, 4, null, 6, 8], 3);
  assert.deepEqual(gappy, [null, null, null, null, 4, 6]);
  assert.deepEqual(ema([1, 2, 3], 0), [null, null, null]);
});

test("MACD is EMA(12) − EMA(26), signal EMA(9) of it, histogram the difference", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + 10 * Math.sin(i / 6) + i * 0.3);
  const m = macd(closes);
  const f = ema(closes, 12);
  const s = ema(closes, 26);
  // First MACD on bar 26 (index 25), first signal and histogram 8 MACD values later.
  assert.equal(m.macd[24], null);
  assert.ok(close(m.macd[25], f[25] - s[25]));
  assert.equal(m.signal[32], null);
  const seed = m.macd.slice(25, 34).reduce((a, b) => a + b, 0) / 9;
  assert.ok(close(m.signal[33], seed));
  assert.ok(close(m.signal[34], 0.2 * m.macd[34] + 0.8 * seed));
  for (let i = 33; i < closes.length; i++) assert.ok(close(m.hist[i], m.macd[i] - m.signal[i]));
  assert.equal(m.hist[32], null);
});

test("MACD on a small hand-worked series", () => {
  // fast 2 (alpha 2/3), slow 3 (alpha 1/2), signal 2.
  const m = macd([10, 12, 11, 15], { fast: 2, slow: 3, signal: 2 });
  // EMA2: 11, 11 → 2/3·11 + 1/3·11 = 11, then 2/3·15 + 1/3·11 = 41/3. EMA3: 11, then 13.
  assert.deepEqual(m.macd.slice(0, 2), [null, null]);
  assert.ok(close(m.macd[2], 0));
  assert.ok(close(m.macd[3], 41 / 3 - 13));
  assert.ok(close(m.signal[3], (0 + (41 / 3 - 13)) / 2));
  assert.ok(close(m.hist[3], 41 / 3 - 13 - (41 / 3 - 13) / 2));
});

test("EMA periods from the settings box", () => {
  assert.deepEqual(parsePeriods("9, 21，55 200"), [9, 21, 55, 200]);
  assert.deepEqual(parsePeriods("20, 20, 0, 1001, x, 50"), [20, 50]);
  assert.deepEqual(parsePeriods("1,2,3,4,5"), [1, 2, 3, 4]);
  assert.deepEqual(parsePeriods(""), EMA_DEFAULTS);
});

// Bars along a path of closes, each opening at the previous close with half a point of wick.
const barsOf = (path) => path.map((c, i) => {
  const o = i ? path[i - 1] : c - 2;
  return { t: i * 60_000, o, h: Math.max(o, c) + 0.5, l: Math.min(o, c) - 0.5, c };
});

test("SMC: a break of the internal high is a BOS, the break back down a CHoCH, with their order blocks", () => {
  const path = [];
  for (let i = 0; i < 10; i++) path.push(100 + 2 * i); // up to 118
  for (let i = 1; i <= 10; i++) path.push(118 - 2 * i); // down to 98
  for (let i = 1; i <= 15; i++) path.push(98 + 2 * i); // up to 128, through 118
  for (let i = 1; i <= 25; i++) path.push(128 - 2 * i); // down to 78, through 98
  const r = runSmc(barsOf(path));
  // Internal (5-bar) pivots: the high on bar 10 confirmed on bar 15, the low on bar 20 on bar 25.
  assert.deepEqual(
    r.pivots.filter((p) => p.kind === "internal").map((p) => [p.side, p.level, p.idx, p.at]),
    [["low", 97.5, 0, 5], ["high", 118.5, 10, 15], ["low", 97.5, 20, 25], ["high", 128.5, 35, 40]],
  );
  assert.deepEqual(r.structures, [
    // Bar 30 is the first close (120) above 118.5; no trend yet, so a BOS.
    { kind: "internal", tag: "BOS", bias: 1, level: 118.5, idx: 10, at: 30 },
    // Bar 50 closes at 96, under the 97.5 low, against the bullish trend: a CHoCH.
    { kind: "internal", tag: "CHoCH", bias: -1, level: 97.5, idx: 20, at: 50 },
  ]);
  // The BOS stored the lowest bar since the pivot (bar 19, 97.5) as a bullish OB, which the fall
  // then traded through; the CHoCH stored the highest bar since its pivot (bar 34) as bearish.
  assert.deepEqual(r.final.obs.map(({ hi, lo, idx, bias }) => ({ hi, lo, idx, bias })), [{ hi: 128.5, lo: 125.5, idx: 34, bias: -1 }]);
  const before = runSmc(barsOf(path.slice(0, 50)));
  assert.deepEqual(before.final.obs.map(({ hi, lo, idx, bias }) => ({ hi, lo, idx, bias })), [{ hi: 100.5, lo: 97.5, idx: 19, bias: 1 }]);
  assert.deepEqual(r.final.trend, { internal: -1, swing: 0 });
  // No 50-bar swing pivot yet: nothing to call Strong or Weak.
  assert.ok(Number.isNaN(r.final.trailing.top) && r.final.trailing.topIdx === -1);
});

test("SMC: a fair value gap opens after a strong bar and closes once price trades through it", () => {
  const bars = [];
  let c = 100;
  for (let i = 0; i < 30; i++) {
    const o = c;
    c = o + (i % 2 ? 0.4 : -0.4);
    bars.push({ t: i * 60_000, o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c });
  }
  const a = bars.at(-1); // high a.h
  bars.push({ t: 30 * 60_000, o: a.c, h: a.c + 8.2, l: a.c - 0.1, c: a.c + 8 }); // strong bar
  const b = bars.at(-1);
  bars.push({ t: 31 * 60_000, o: b.c, h: b.c + 1, l: a.h + 3, c: b.c + 0.5 }); // gap above a.h
  const open = runSmc(bars);
  assert.deepEqual(open.final.fvgs.map(({ top, bottom, bias, at }) => ({ top, bottom, bias, at })), [{ top: a.h + 3, bottom: a.h, bias: 1, at: 31 }]);
  bars.push({ t: 32 * 60_000, o: b.c, h: b.c, l: a.h - 1, c: a.h }); // back through the gap
  assert.deepEqual(runSmc(bars).final.fvgs, []);
});

// Three days of BTC 1-minute bars from the track record, as 5-minute bars.
function realBars() {
  const rows = ["01", "02", "03"].flatMap((d) => JSON.parse(readFileSync(new URL(`../data/track-record/bingx-1m/BTC-USDT-2025-12-${d}.json`, import.meta.url), "utf8")));
  const out = [];
  for (const [t, o, h, l, c] of rows) {
    const k = Math.floor(t / 300_000) * 300_000;
    const bar = out.at(-1);
    if (bar && bar.t === k) {
      bar.h = Math.max(bar.h, h);
      bar.l = Math.min(bar.l, l);
      bar.c = c;
    } else out.push({ t: k, o, h, l, c });
  }
  return out;
}

test("SMC: the lab and the track record share one implementation", () => {
  assert.equal(trackRecordSmc, runSmc);
});

test("SMC: what the lab draws after bar k is what the track record's snapshot at k holds", () => {
  const bars = realBars();
  assert.equal(bars.length, 864);
  // From 400 bars on, ATR(200) is seeded the same way in a prefix as in the whole run.
  const ks = [400, 457, 500, 701, 864 - 1];
  const full = trackRecordSmc(bars, new Set(ks));
  for (const k of ks) {
    const snap = full.snapshots.get(k);
    const lab = runSmc(bars.slice(0, k)).final;
    assert.deepEqual(lab.obs, snap.obs, `order blocks before bar ${k}`);
    assert.deepEqual(lab.fvgs, snap.fvgs, `FVGs before bar ${k}`);
    assert.deepEqual(lab.trend, snap.trend, `trend before bar ${k}`);
    assert.deepEqual(runSmc(bars.slice(0, k)).structures, full.structures.filter((s) => s.at < k), `BOS/CHoCH before bar ${k}`);
  }
  // Pinned so a change to the rules shows up here (and in the track record's setups).
  const count = (list, f) => list.filter(f).length;
  assert.deepEqual(
    {
      internalBos: count(full.structures, (s) => s.kind === "internal" && s.tag === "BOS"),
      internalChoch: count(full.structures, (s) => s.kind === "internal" && s.tag === "CHoCH"),
      swing: count(full.structures, (s) => s.kind === "swing"),
      eqs: full.eqs.length,
      obs: full.final.obs.length,
      fvgs: full.final.fvgs.length,
    },
    { internalBos: 21, internalChoch: 23, swing: 5, eqs: 5, obs: 5, fvgs: 9 },
  );
  const tr = full.final.trailing;
  assert.ok(tr.top >= Math.max(...bars.slice(tr.topIdx).map((b) => b.h)));
  assert.ok(tr.bottom <= Math.min(...bars.slice(tr.bottomIdx).map((b) => b.l)));
  assert.equal(tr.high, full.final.trend.swing === -1 ? "Strong High" : "Weak High");
  assert.equal(tr.low, full.final.trend.swing === 1 ? "Strong Low" : "Weak Low");
});
