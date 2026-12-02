// Classic chart studies for the order-flow lab with the standard definitions: EMA with
// alpha = 2 / (period + 1), seeded by the simple average of its first `period` values; MACD =
// EMA(fast) − EMA(slow) of closes, signal = EMA(signal) of MACD, histogram = MACD − signal. Values
// before a series has enough bars are null, so a short history draws a shorter line, not a wrong one.
// The seed fades out (under 0.1 % of it remains after about 3.5 × period bars).

export const EMA_DEFAULTS = [20, 50, 200];
export const MACD_DEFAULTS = { fast: 12, slow: 26, signal: 9 };

/** EMA of `values` (numbers, or null for "no value yet"); the first value comes after `period` non-null values. */
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  const p = Math.floor(period);
  if (!(p >= 1)) return out;
  const alpha = 2 / (p + 1);
  let seen = 0;
  let sum = 0;
  let v = null;
  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    if (x == null || !Number.isFinite(x)) continue;
    if (v == null) {
      sum += x;
      if (++seen === p) v = sum / p;
      else continue;
    } else v = alpha * x + (1 - alpha) * v;
    out[i] = v;
  }
  return out;
}

/** MACD of `values`: { macd, signal, hist }, each as long as `values`, null where not yet defined. */
export function macd(values, { fast = MACD_DEFAULTS.fast, slow = MACD_DEFAULTS.slow, signal = MACD_DEFAULTS.signal } = {}) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = f.map((a, i) => (a == null || s[i] == null ? null : a - s[i]));
  const sig = ema(line, signal);
  const hist = line.map((m, i) => (m == null || sig[i] == null ? null : m - sig[i]));
  return { macd: line, signal: sig, hist };
}

/** EMA periods from user input: whole numbers 1–1000, unique, at most four, in the order given. */
export function parsePeriods(text, fallback = EMA_DEFAULTS) {
  const list = [];
  for (const part of String(text ?? "").split(/[\s,，、]+/)) {
    const n = Number(part);
    if (Number.isInteger(n) && n >= 1 && n <= 1000 && !list.includes(n)) list.push(n);
  }
  return list.length ? list.slice(0, 4) : [...fallback];
}
