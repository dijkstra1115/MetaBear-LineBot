// The trade chart shared by the track record page and the homepage: the real minutes around one
// trade with its entry, stop, target, partial closes and exit. `compact` drops the price axis, time
// labels and the rule-drawn zones for the small homepage cards; zones from the owner's screenshots
// stay, without their labels.

export const MINUTE = 60_000;
export const C = { bg: "#05090f", grid: "rgba(120,160,190,0.08)", text: "#c4d0d6", dim: "#73899c", up: "#78e1d5", down: "#f09a5a", gold: "#e8bd7d", white: "#edf2ed" };

export const taipei = (t, withDate = true) => {
  const d = new Date(t + 8 * 3_600_000).toISOString();
  return withDate ? `${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)} ${d.slice(11, 16)}` : d.slice(11, 16);
};
export const fmt = (p) => p.toLocaleString("en-US", { maximumFractionDigits: 2 });
export const signed = (v, d) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(d)}`;

/** Minute bars → bars of `step` minutes. */
function group(bars, step) {
  if (step === 1) return bars;
  const out = new Map();
  for (const [t, o, h, l, c] of bars) {
    const k = Math.floor(t / (step * MINUTE)) * step * MINUTE;
    const b = out.get(k);
    if (!b) out.set(k, [k, o, h, l, c]);
    else (b[2] = Math.max(b[2], h)), (b[3] = Math.min(b[3], l)), (b[4] = c);
  }
  return [...out.values()];
}

// Colours follow the SMC indicator on the owner's TradingView: bearish zones red, bullish blue,
// FVGs green/orange.
const ZONE = {
  "ob-bear": ["rgba(240,110,110,0.13)", "rgba(240,110,110,0.5)"],
  "ob-bull": ["rgba(90,140,235,0.16)", "rgba(120,160,240,0.55)"],
  "fvg-bull": ["rgba(120,225,150,0.12)", "rgba(120,225,150,0.5)"],
  "fvg-bear": ["rgba(240,154,90,0.12)", "rgba(240,154,90,0.5)"],
};
const LEVEL = { bull: "rgba(120,225,213,0.85)", bear: "rgba(240,120,120,0.85)", neutral: "rgba(237,242,237,0.7)" };

/** What the owner's screenshot of the setup shows (data/track-record/screenshot-marks.json), on the real bars. */
function drawMarked(ctx, drawn, { x, y, top, bottom, plotW, endX, compact }) {
  const clampX = (v) => Math.max(0, Math.min(plotW, v));
  const tags = [];
  const tag = (text, tx, ty, color) => {
    if (compact || !text) return;
    const w = ctx.measureText(text).width;
    const r = { x: Math.max(2, Math.min(tx, plotW - w - 4)), y: ty, w, h: 12 };
    for (let n = 0; n < 8 && tags.some((p) => r.x < p.x + p.w + 6 && p.x < r.x + r.w + 6 && r.y < p.y + p.h && p.y < r.y + r.h); n++) r.y += 13;
    tags.push(r);
    ctx.fillStyle = color;
    ctx.fillText(text, r.x, r.y + 10);
  };
  ctx.lineWidth = 1;
  for (const z of drawn.zones) {
    const [fill, stroke] = ZONE[`${z.kind}-${z.dir}`] ?? ZONE["ob-bear"];
    const zx = clampX(x(z.t));
    const ex = z.t1 ? clampX(x(z.t1)) : endX;
    const ya = Math.max(top, y(z.hi));
    const yb = Math.min(bottom, y(z.lo));
    if (yb <= ya || ex <= zx) continue;
    ctx.fillStyle = fill;
    ctx.fillRect(zx, ya, ex - zx, yb - ya);
    ctx.strokeStyle = stroke;
    ctx.strokeRect(Math.round(zx) + 0.5, Math.round(ya) + 0.5, Math.round(ex - zx), Math.round(yb - ya));
    tag(z.label, zx + 4, ya + 1, stroke);
  }
  for (const l of drawn.levels) {
    const lx = clampX(x(l.t));
    const ex = l.t1 ? clampX(x(l.t1)) : endX;
    const ly = Math.round(y(l.price)) + 0.5;
    if (ex <= lx || ly < top || ly > bottom) continue;
    ctx.strokeStyle = LEVEL[l.dir] ?? LEVEL.neutral;
    ctx.setLineDash(l.dash === false ? [] : [4, 3]);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(ex, ly);
    ctx.stroke();
    ctx.setLineDash([]);
    tag(l.label, lx + 4, l.below ? ly + 2 : ly - 14, LEVEL[l.dir] ?? LEVEL.neutral);
  }
  for (const l of drawn.lines) {
    ctx.strokeStyle = "rgba(237,242,237,0.8)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x(l.a[0]), y(l.a[1]));
    ctx.lineTo(x(l.b[0]), y(l.b[1]));
    ctx.stroke();
    ctx.lineWidth = 1;
    tag(l.label, x(l.a[0]) + 4, y(l.a[1]) - 14, C.text);
  }
}

export function drawTrade(canvas, card, { compact = false } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  if (!card.bars.length) return;
  // A compact chart keeps about 60 candles so they stay readable at card size.
  const step = compact ? ([1, 2, 3, 5, 10, 15].find((s) => card.bars.length / s <= 60) ?? 15) : card.bars.length > 160 ? 5 : 1;
  const bars = group(card.bars, step);
  const axisW = compact ? 0 : 64;
  const plotW = W - axisW;
  const top = compact ? 8 : 12;
  const bottom = H - (compact ? 8 : 22);
  const target = card.legs.at(-1).target;
  const drawn = card.drawn;
  const drawnPrices = drawn ? [...drawn.zones.flatMap((z) => [z.lo, z.hi]), ...drawn.levels.map((l) => l.price), ...drawn.lines.flatMap((l) => [l.a[1], l.b[1]])] : [];
  const prices = [...bars.flatMap((b) => [b[2], b[3]]), card.entry, card.stop, card.legs[0].target, target, ...drawnPrices];
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  const pad = (hi - lo) * 0.06;
  lo -= pad;
  hi += pad;
  const y = (p) => top + ((hi - p) / (hi - lo)) * (bottom - top);
  const t0 = bars[0][0];
  const slot = plotW / (bars.length + 2);
  const x = (t) => (((t - t0) / (step * MINUTE)) + 0.5) * slot;

  // Grid and price axis.
  ctx.font = "11px 'JetBrains Mono Variable', ui-monospace, monospace";
  ctx.textBaseline = "middle";
  const tick = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => (hi - lo) / s <= 6) ?? 1000;
  for (let p = Math.ceil(lo / tick) * tick; p <= hi; p += tick) {
    ctx.strokeStyle = C.grid;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y(p)) + 0.5);
    ctx.lineTo(plotW, Math.round(y(p)) + 0.5);
    ctx.stroke();
    if (compact) continue;
    ctx.fillStyle = C.dim;
    ctx.fillText(fmt(p), plotW + 8, y(p));
  }
  ctx.textBaseline = "alphabetic";
  // Time labels every ~90 px, skipping one that would run into the previous label.
  const every = Math.max(1, Math.ceil(90 / slot));
  let lastX = -Infinity;
  bars.forEach((b, i) => {
    const lx = x(b[0]) - 16;
    if (compact || i % every || lx < 0 || lx > plotW - 34 || lx < lastX + 44) return;
    ctx.fillStyle = C.dim;
    ctx.fillText(taipei(b[0], false), lx, H - 6);
    lastX = lx;
  });

  // Position box: profit zone to the final target, risk zone to the first stop, entry to exit.
  const x0 = x(card.openT);
  const x1 = card.exit ? x(card.exit.t) : plotW;
  ctx.fillStyle = "rgba(120,225,213,0.13)";
  ctx.fillRect(x0, Math.min(y(card.entry), y(target)), x1 - x0, Math.abs(y(target) - y(card.entry)));
  ctx.fillStyle = "rgba(240,154,90,0.13)";
  ctx.fillRect(x0, Math.min(y(card.entry), y(card.stop)), x1 - x0, Math.abs(y(card.stop) - y(card.entry)));
  const level = (p, color, dash) => {
    ctx.strokeStyle = color;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x0, Math.round(y(p)) + 0.5);
    ctx.lineTo(plotW, Math.round(y(p)) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  level(card.entry, C.white, []);
  level(card.stop, C.down, [5, 4]);
  level(target, C.up, [5, 4]);

  // Zones up to the entry: for trades with no logic the order blocks and FVGs the entry sat in
  // (事後分析); for trades with logic the zones and swept levels that logic names.
  const TF = { 1: "1m", 5: "5m", 15: "15m", 60: "1h" };
  const KIND = { ob: "OB", fvg: "FVG", ifvg: "iFVG" };
  ctx.font = "10.5px 'JetBrains Mono Variable', ui-monospace, monospace";
  // Trades with the owner's screenshots draw what those screenshots show instead (drawMarked).
  const zones = compact || drawn ? [] : ((card.analysis ?? card.marks)?.zones ?? []);
  // Labels step right, then down, past the ones already placed, and stay left of the entry.
  const placed = [];
  const label = (text, x1, y1, color) => {
    const w = ctx.measureText(text).width;
    const x2 = Math.max(2, Math.min(x1, x0 - w - 4));
    const r = { x: x2, y: y1, w, h: 12 };
    const hit = () => placed.some((p) => r.x < p.x + p.w + 6 && p.x < r.x + r.w + 6 && r.y < p.y + p.h && p.y < r.y + r.h);
    for (let n = 0; n < 12 && hit(); n++) {
      if (r.x + 2 * w + 10 < x0) r.x += w + 8;
      else (r.x = x2), (r.y += 13);
    }
    placed.push(r);
    ctx.fillStyle = color;
    ctx.fillText(text, r.x, r.y + 10);
  };
  for (const z of zones.filter((z) => z.kind !== "sweep")) {
    const zx = Math.max(0, x(z.t));
    const ya = Math.max(top, y(z.hi));
    const yb = Math.min(bottom, y(z.lo));
    if (yb <= ya || zx >= x0) continue;
    ctx.fillStyle = "rgba(232,189,125,0.10)";
    ctx.fillRect(zx, ya, x0 - zx, yb - ya);
    ctx.strokeStyle = "rgba(232,189,125,0.45)";
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(Math.round(zx) + 0.5, Math.round(ya) + 0.5, Math.round(x0 - zx), Math.round(yb - ya));
    ctx.setLineDash([]);
    label(`${TF[z.tf]} ${KIND[z.kind]}`, zx + 4, ya + 1, C.gold);
  }
  // Swept levels: from the high or low to the bar that took it.
  for (const s of zones.filter((z) => z.kind === "sweep")) {
    const sx = Math.max(0, x(s.t));
    const ex = Math.min(x0, x(s.t1) + slot);
    const sy = Math.round(y(s.level)) + 0.5;
    if (ex <= sx || sy < top || sy > bottom) continue;
    ctx.strokeStyle = "rgba(237,242,237,0.6)";
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, sy);
    ctx.stroke();
    ctx.setLineDash([]);
    const low = card.side === "long";
    label(`${TF[s.tf]} ${s.eq ? (low ? "EQL" : "EQH") : low ? "掃低" : "掃高"}`, sx + 4, sy + (low ? 3 : -15), C.text);
  }
  // Zones and levels with no end run to the exit, not across the minutes after it.
  if (drawn) drawMarked(ctx, drawn, { x, y, top, bottom, plotW, endX: x1, compact });

  // Candles.
  const bw = Math.max(1, Math.min(9, slot * 0.62));
  for (const [t, o, h, l, c] of bars) {
    const cx = Math.round(x(t)) + 0.5;
    ctx.strokeStyle = ctx.fillStyle = c >= o ? C.up : C.down;
    ctx.beginPath();
    ctx.moveTo(cx, y(h));
    ctx.lineTo(cx, y(l));
    ctx.stroke();
    const yo = y(Math.max(o, c));
    ctx.fillRect(cx - bw / 2, yo, bw, Math.max(1, y(Math.min(o, c)) - yo));
  }

  // Axis tags for the three levels.
  const tag = (p, text, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(plotW, y(p) - 9, axisW, 18);
    ctx.fillStyle = C.bg;
    ctx.textBaseline = "middle";
    ctx.fillText(text, plotW + 6, y(p));
    ctx.textBaseline = "alphabetic";
  };
  if (!compact) {
    tag(target, fmt(target), C.up);
    tag(card.stop, fmt(card.stop), C.down);
    tag(card.entry, fmt(card.entry), C.white);
  }

  // Entry, partial closes and the exit.
  const dot = (t, p, color, r = 4.5) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x(t), y(p), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = C.bg;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineWidth = 1;
  };
  dot(card.openT, card.entry, C.white);
  for (const f of card.fills.slice(0, -1)) dot(f.t, f.price, C.gold, 4);
  if (card.exit) {
    const color = card.exit.r > 0 ? C.up : card.exit.r < 0 ? C.down : C.white;
    dot(card.exit.t, card.exit.price, color, 5.5);
    if (compact) return; // the card prints the result under the chart
    const text = `${card.exit.label} ${signed(card.exit.r, 1)}R`;
    ctx.font = "600 12px 'Noto Sans TC Variable', system-ui, sans-serif";
    const w = ctx.measureText(text).width + 12;
    const lx = Math.min(plotW - w - 4, x(card.exit.t) + 10);
    const ly = y(card.exit.price) + (card.exit.r < 0 === (card.side === "long") ? 14 : -30);
    ctx.fillStyle = color;
    ctx.fillRect(lx, ly, w, 20);
    ctx.fillStyle = C.bg;
    ctx.fillText(text, lx + 6, ly + 14);
  }
}
