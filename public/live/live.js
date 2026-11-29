// The live-stream chart (OBS browser source, see docs/LIVE-STREAM.md). Two modes:
//   /live/            BingX's 1-minute candles, kept current from its live trades, with the position
//                     the owner sets on the desk (/api/live/position). ?m=eth picks the market shown
//                     while no position is open.
//   /live/?replay=id  a trade from the track record played on the same screen from its real
//                     1-minute bars (/track-record/cards.json), with the order blocks, FVGs and swept
//                     levels its logic names. ?speed=10 plays faster; Space pauses, ← → step a
//                     minute, R restarts. With ?render the video exporter
//                     (motion/tools/live-replay.mjs) sets the time of every frame.
// P&L shows only in R and price %.
import { MARKETS, REPLAY_MARKETS } from "../lab/orderflow/markets.js";
import { BINGX_WS, gunzipText, parseBingxTrades } from "../lab/orderflow/bingx.js";
import { C, fmt, signed, taipei } from "../track-record/chart.js";
import { partial, replayPosition } from "./replay.js";

const MINUTE = 60_000;
const NAMES = { btc: "BTC", eth: "ETH", sol: "SOL", xau: "黃金" };
const SYMBOL = { btc: MARKETS.btc.bingx, eth: MARKETS.eth.bingx, sol: REPLAY_MARKETS.sol.bingx, xau: REPLAY_MARKETS.xau.bingx };
const SHOW_CLOSED = 30 * MINUTE; // a closed trade's result stays on screen this long
const KEEP = 300; // minutes kept in memory
const TF = { 1: "1m", 5: "5m", 15: "15m", 60: "1h" };
const KIND = { ob: "OB", fvg: "FVG", ifvg: "iFVG" };

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const params = new URLSearchParams(location.search);
const idleMarket = SYMBOL[params.get("m")] ? params.get("m") : "btc";
const replayId = params.get("replay");

const state = {
  market: null,
  bars: new Map(), // minute → [t, o, h, l, c]
  last: null,
  lastTrade: 0,
  position: null,
  zones: [], // replay only: the zones and swept levels the trade's logic names
  replay: null,
};

/** The position on screen: the open one, or the last one for a while after it closed. */
function shown() {
  const p = state.position;
  if (state.replay || !p || !p.closedAt) return p;
  return Date.now() - Date.parse(p.closedAt) < SHOW_CLOSED ? p : null;
}

// ---- live data ----

async function loadBars(market) {
  try {
    const res = await fetch(`/api/live/klines?m=${market}`);
    if (!res.ok) return;
    const { bars } = await res.json();
    if (market !== state.market) return;
    const newest = bars.at(-1)?.[0];
    for (const b of bars) {
      const live = state.bars.get(b[0]);
      // The minute still forming keeps what the live trades added to it.
      state.bars.set(b[0], live && b[0] === newest ? [b[0], b[1], Math.max(b[2], live[2]), Math.min(b[3], live[3]), live[4]] : b);
    }
    const keys = [...state.bars.keys()].sort((a, b) => a - b);
    for (const k of keys.slice(0, -KEEP)) state.bars.delete(k);
    state.last ??= bars.at(-1)?.[4] ?? null;
  } catch {
    /* the next refresh tries again */
  }
}

function onTrade({ t, price }) {
  const m = Math.floor(t / MINUTE) * MINUTE;
  const bar = state.bars.get(m);
  if (bar) (bar[2] = Math.max(bar[2], price)), (bar[3] = Math.min(bar[3], price)), (bar[4] = price);
  else state.bars.set(m, [m, price, price, price, price]);
  state.last = price;
  state.lastTrade = Date.now();
}

let ws = null;
let lastMessage = 0;
function connect() {
  const market = state.market;
  const topic = `${SYMBOL[market]}@trade`;
  const sock = new WebSocket(BINGX_WS);
  ws = sock;
  sock.binaryType = "arraybuffer";
  lastMessage = Date.now();
  sock.onopen = () => sock.send(JSON.stringify({ id: topic, reqType: "sub", dataType: topic }));
  // Frames are gzipped; decode them in order.
  let inbox = Promise.resolve();
  sock.onmessage = (e) => {
    lastMessage = Date.now();
    inbox = inbox
      .then(async () => {
        const text = await gunzipText(e.data);
        if (text === "Ping" || text === "ping") return sock.send("Pong");
        const m = JSON.parse(text);
        if (m.dataType === topic && m.data && market === state.market) for (const tr of parseBingxTrades(m.data)) onTrade(tr);
      })
      .catch(() => {});
  };
  sock.onclose = () => {
    if (ws === sock) setTimeout(() => ws === sock && connect(), 2000);
  };
}

function switchMarket(market) {
  state.market = market;
  state.bars.clear();
  state.last = null;
  state.lastTrade = 0;
  const old = ws;
  connect();
  old?.close();
  loadBars(market);
}

async function pollPosition() {
  try {
    const res = await fetch("/api/live/position");
    if (res.ok) state.position = (await res.json()).position;
  } catch {
    /* keep the last known position */
  }
  const market = shown()?.market ?? idleMarket;
  if (market !== state.market) switchMarket(market);
}

// ---- replay ----

function replayTick() {
  const r = state.replay;
  const now = performance.now();
  if (!r.paused) r.at = Math.min(r.end, r.at + (now - r.wall) * r.speed);
  r.wall = now;
  state.bars.clear();
  for (const b of r.card.bars) {
    if (b[0] + MINUTE <= r.at) state.bars.set(b[0], b);
    else if (b[0] <= r.at) state.bars.set(b[0], partial(b, (r.at - b[0]) / MINUTE));
  }
  state.last = [...state.bars.values()].at(-1)?.[4] ?? null;
  state.lastTrade = Date.now();
  state.position = replayPosition(r.card, r.at);
}

async function startReplay(id) {
  let card;
  try {
    card = (await (await fetch("/track-record/cards.json")).json()).cards.find((c) => c.id === id);
  } catch {
    /* reported below */
  }
  if (!card) {
    $("[data-pos]").replaceChildren(el("p", "live-idle", "找不到這筆交易。"));
    return false;
  }
  const lead = clamp(Number(params.get("lead")) || 15, 1, 55); // minutes shown before the entry
  const start = Math.max(card.bars[0][0] + 5 * MINUTE, card.openT - lead * MINUTE);
  state.market = card.market;
  state.zones = (card.marks ?? card.analysis)?.zones ?? [];
  state.replay = { card, start, end: card.bars.at(-1)[0] + MINUTE - 1, at: start, wall: performance.now(), speed: clamp(Number(params.get("speed")) || 1, 0.25, 120), paused: false };
  $(".live-brand b").textContent = "實盤紀錄";
  $(".live-foot").textContent = `1R＝進場到停損的距離 · 百分比是價格變動，不含槓桿 · 價格：${card.source} 永續合約，台灣時間 · 實盤交易紀錄，非投資建議`;
  document.addEventListener("keydown", (e) => {
    const r = state.replay;
    if (e.key === " ") r.paused = !r.paused;
    else if (e.key === "ArrowRight") r.at = Math.min(r.end, r.at + MINUTE);
    else if (e.key === "ArrowLeft") r.at = Math.max(card.bars[0][0], r.at - MINUTE);
    else if (e.key === "r" || e.key === "R") r.at = r.start;
    else return;
    e.preventDefault();
  });
  return true;
}

// ---- chart ----

const nice = (span) => {
  const raw = span / 6;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw);
};

function draw() {
  const canvas = $("[data-chart]");
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (!W || !H) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const s = Math.max(1, Math.min(2.2, H / 420)); // type and marks grow with the source
  const mono = (px, weight = 400) => `${weight} ${Math.round(px * s)}px 'JetBrains Mono Variable', ui-monospace, monospace`;
  const all = [...state.bars.values()].sort((a, b) => a[0] - b[0]);
  if (!all.length) {
    ctx.fillStyle = C.dim;
    ctx.font = mono(14);
    ctx.fillText("載入 K 線中…", 16 * s, 28 * s);
    return;
  }
  const p = shown();
  const axisW = 78 * s;
  const plotW = W - axisW;
  const top = 14 * s;
  const bottom = H - 26 * s;
  const nowM = all.at(-1)[0];
  // About 9 px a candle, at least 40; widened back to ten minutes before the entry when it is older.
  const fit = Math.max(40, Math.floor(plotW / (9 * s)));
  const minute = (iso) => Math.floor(Date.parse(iso) / MINUTE) * MINUTE;
  const openM = p ? minute(p.pending ? p.postedAt : p.openedAt) : null;
  const closeM = p?.closedAt ? minute(p.closedAt) : null;
  let from = nowM - (fit - 5) * MINUTE;
  if (openM != null && openM - 10 * MINUTE < from) from = openM - 10 * MINUTE;
  const bars = all.filter((b) => b[0] >= from);
  if (!bars.length) return;
  const t0 = bars[0][0];
  const slots = Math.max(fit, (nowM - t0) / MINUTE + 6);
  const slot = plotW / slots;
  const x = (t) => ((t - t0) / MINUTE + 0.5) * slot;

  const levels = p ? [p.entry, p.currentStop, ...p.targets] : [];
  // Replay: the zones already formed stay in view, as far as two risks past the entry and stop.
  const near = [];
  if (state.replay) {
    const { entry, legs } = state.replay.card;
    const risk = Math.abs(entry - legs[0].stop);
    const [a, b] = [Math.min(entry, legs[0].stop) - 2 * risk, Math.max(entry, legs[0].stop) + 2 * risk];
    for (const z of state.zones.filter((z) => (z.kind === "sweep" ? z.t1 : z.t) <= nowM))
      near.push(...(z.kind === "sweep" ? [z.level] : [z.lo, z.hi]).map((v) => clamp(v, a, b)));
  }
  const prices = [...bars.flatMap((b) => [b[2], b[3]]), ...levels, ...near];
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  const pad = (hi - lo || hi * 0.001) * 0.08;
  lo -= pad;
  hi += pad;
  const y = (v) => top + ((hi - v) / (hi - lo)) * (bottom - top);

  // Grid, price axis and times.
  ctx.font = mono(12);
  ctx.textBaseline = "middle";
  const step = nice(hi - lo);
  // An axis price under a level's tag or the live price's tag is left out.
  const tagged = [...levels, ...(state.last != null && !p?.closedAt ? [state.last] : [])].map(y);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    ctx.strokeStyle = C.grid;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y(v)) + 0.5);
    ctx.lineTo(plotW, Math.round(y(v)) + 0.5);
    ctx.stroke();
    if (tagged.some((ty) => Math.abs(ty - y(v)) < 16 * s)) continue;
    ctx.fillStyle = C.dim;
    ctx.fillText(fmt(v), plotW + 8 * s, y(v));
  }
  ctx.textBaseline = "alphabetic";
  const every = Math.max(1, Math.ceil((110 * s) / slot));
  for (const b of bars) {
    if (((b[0] - t0) / MINUTE) % every) continue;
    const lx = x(b[0]) - 18 * s;
    if (lx < 0 || lx > plotW - 40 * s) continue;
    ctx.fillStyle = C.dim;
    ctx.fillText(taipei(b[0], false), lx, H - 8 * s);
  }

  // Replay: the order blocks and FVGs the logic names, up to the entry (or now, before it), and
  // the levels swept once the sweep has happened.
  let placed = [];
  if (state.zones.length) {
    const edge = p && !p.pending ? x(minute(p.openedAt)) : x(nowM) + slot / 2;
    ctx.font = mono(11, 600);
    // Zones that start at the same place would print their names on top of each other: each
    // label steps right, past the ones already placed. They are printed over the candles.
    placed = [];
    const label = (text, lx, ly, color) => {
      const w = ctx.measureText(text).width;
      const r = { x: lx, y: ly, w, h: 13 * s };
      const hit = () => placed.some((q) => r.x < q.x + q.w + 8 * s && q.x < r.x + r.w + 8 * s && r.y - r.h < q.y && q.y - q.h < r.y);
      for (let n = 0; n < 8 && hit(); n++) r.x += w + 10 * s;
      placed.push({ ...r, text, color });
    };
    for (const z of state.zones.filter((z) => z.kind !== "sweep" && z.t <= nowM)) {
      const zx = Math.max(0, x(z.t));
      const ya = Math.max(top, y(z.hi));
      const yb = Math.min(bottom, y(z.lo));
      if (yb <= ya || zx >= edge) continue;
      ctx.fillStyle = "rgba(232,189,125,0.12)";
      ctx.fillRect(zx, ya, edge - zx, yb - ya);
      ctx.strokeStyle = "rgba(232,189,125,0.55)";
      ctx.setLineDash([3 * s, 3 * s]);
      ctx.strokeRect(Math.round(zx) + 0.5, Math.round(ya) + 0.5, Math.round(edge - zx), Math.round(yb - ya));
      ctx.setLineDash([]);
      label(`${TF[z.tf]} ${KIND[z.kind]}`, zx + 6 * s, ya + 14 * s, C.gold);
    }
    const low = state.replay?.card.side === "long";
    for (const z of state.zones.filter((z) => z.kind === "sweep" && z.t1 <= nowM)) {
      const sy = Math.round(y(z.level)) + 0.5;
      if (sy < top || sy > bottom) continue;
      const sx = Math.max(0, x(z.t));
      ctx.strokeStyle = "rgba(237,242,237,0.7)";
      ctx.setLineDash([2 * s, 3 * s]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(x(z.t1) + slot, sy);
      ctx.stroke();
      ctx.setLineDash([]);
      label(`${TF[z.tf]} ${z.eq ? (low ? "EQL" : "EQH") : low ? "掃低" : "掃高"}`, sx + 6 * s, sy + (low ? 16 * s : -6 * s), C.text);
    }
  }

  // The position: risk to the stop, room to the last target, from the entry minute on. A posted
  // order not filled yet shows only its lines.
  if (p) {
    const x0 = Math.max(0, x(openM));
    const x1 = closeM != null ? x(closeM) : plotW;
    const far = p.targets.at(-1);
    if (!p.pending) {
      if (far != null) {
        ctx.fillStyle = "rgba(120,225,213,0.12)";
        ctx.fillRect(x0, Math.min(y(p.entry), y(far)), x1 - x0, Math.abs(y(far) - y(p.entry)));
      }
      ctx.fillStyle = "rgba(240,154,90,0.12)";
      ctx.fillRect(x0, Math.min(y(p.entry), y(p.currentStop)), x1 - x0, Math.abs(y(p.currentStop) - y(p.entry)));
    }
    const line = (v, color, dash) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = s;
      ctx.setLineDash(dash.map((d) => d * s));
      ctx.beginPath();
      ctx.moveTo(x0, Math.round(y(v)) + 0.5);
      ctx.lineTo(plotW, Math.round(y(v)) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    };
    if (p.currentStop !== p.stop && y(p.stop) > top && y(p.stop) < bottom) line(p.stop, "rgba(240,154,90,0.35)", [2, 4]);
    line(p.entry, C.white, p.pending ? [6, 4] : []);
    line(p.currentStop, C.down, [6, 4]);
    for (const t of p.targets) line(t, C.up, [6, 4]);
  }

  // Candles.
  const bw = Math.max(1, Math.min(14 * s, slot * 0.62));
  for (const [t, o, h, l, c] of bars) {
    const cx = Math.round(x(t)) + 0.5;
    ctx.strokeStyle = ctx.fillStyle = c >= o ? C.up : C.down;
    ctx.lineWidth = Math.max(1, s * 0.8);
    ctx.beginPath();
    ctx.moveTo(cx, y(h));
    ctx.lineTo(cx, y(l));
    ctx.stroke();
    const yo = y(Math.max(o, c));
    ctx.fillRect(cx - bw / 2, yo, bw, Math.max(1, y(Math.min(o, c)) - yo));
  }
  ctx.lineWidth = 1;
  ctx.font = mono(11, 600);
  for (const q of placed) {
    ctx.fillStyle = "rgba(5,9,15,0.75)";
    ctx.fillRect(q.x - 3 * s, q.y - 11 * s, q.w + 6 * s, 14 * s);
    ctx.fillStyle = q.color;
    ctx.fillText(q.text, q.x, q.y);
  }

  // Axis tags: the levels, then the live price on top.
  const tag = (v, text, color, ink = C.bg) => {
    ctx.fillStyle = color;
    ctx.fillRect(plotW, y(v) - 10 * s, axisW, 20 * s);
    ctx.fillStyle = ink;
    ctx.textBaseline = "middle";
    ctx.fillText(text, plotW + 6 * s, y(v));
    ctx.textBaseline = "alphabetic";
  };
  ctx.font = mono(12, 600);
  if (p) {
    for (const t of p.targets) tag(t, fmt(t), C.up);
    tag(p.currentStop, fmt(p.currentStop), C.down);
    tag(p.entry, fmt(p.entry), C.white);
  }
  const dot = (t, v, color, r) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x(t), y(v), r * s, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = C.bg;
    ctx.lineWidth = 2 * s;
    ctx.stroke();
    ctx.lineWidth = 1;
  };
  if (p && !p.pending && openM >= t0) dot(openM, p.entry, C.white, 5);
  for (const f of p?.fills ?? []) dot(Math.floor(f.t / MINUTE) * MINUTE, f.price, C.gold, 4.5);
  if (p?.closedAt && closeM >= t0) dot(closeM, p.exit, p.r > 0 ? C.up : p.r < 0 ? C.down : C.white, 6);
  if (state.last != null && !p?.closedAt) {
    const pnl = p && !p.pending ? (p.side === "long" ? 1 : -1) * (state.last - p.entry) : 0;
    const color = pnl > 0 ? C.up : pnl < 0 ? C.down : C.white;
    ctx.strokeStyle = color;
    ctx.setLineDash([2 * s, 3 * s]);
    ctx.beginPath();
    ctx.moveTo(x(nowM), Math.round(y(state.last)) + 0.5);
    ctx.lineTo(plotW, Math.round(y(state.last)) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = mono(13, 700);
    tag(state.last, fmt(state.last), color);
  }
}

// ---- position panel ----

const clock = (ms) => {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

function renderPanel() {
  const market = state.market;
  const replay = state.replay;
  const now = replay ? replay.at : Date.now();
  $("[data-market]").textContent = market ? `${NAMES[market]} 永續` : "—";
  $("[data-price]").textContent = state.last != null ? fmt(state.last) : "—";
  const feed = $("[data-feed]");
  if (replay) {
    const paused = replay.paused && !window.liveRender;
    feed.textContent = `${taipei(replay.at)}${paused ? " · 暫停" : ""}`;
    feed.classList.toggle("on", !paused);
  } else {
    const live = Date.now() - state.lastTrade < 15_000;
    feed.textContent = live ? "即時" : "連線中";
    feed.classList.toggle("on", live);
  }

  const box = $("[data-pos]");
  const p = shown();
  if (!p) {
    box.replaceChildren(el("p", "live-idle", replay ? "等待點位公開。" : "目前沒有持倉，等待下一筆。"));
    return;
  }
  const dir = p.side === "long" ? 1 : -1;
  const closed = Boolean(p.closedAt);
  const risk = Math.abs(p.entry - p.stop);
  const move = (v) => (dir * (v - p.entry)) / risk;
  const price = closed ? p.exit : p.bounds && state.last != null ? clamp(state.last, ...p.bounds) : state.last;
  // Partial closes count at their own price; the rest moves with the market.
  const done = (p.fills ?? []).reduce((a, f) => a + f.size, 0);
  const r = closed ? p.r : p.pending || price == null ? null : (p.fills ?? []).reduce((a, f) => a + f.size * move(f.price), 0) + (1 - done) * move(price);
  const pct = p.pending || price == null ? null : ((dir * (price - p.entry)) / p.entry) * 100;
  const opened = Date.parse(p.openedAt);

  const title = el("div", "live-title");
  const status = p.pending
    ? "掛單中"
    : closed
      ? `${p.label ?? "已平倉"} · 持倉 ${clock(Date.parse(p.closedAt) - opened)}`
      : `持倉 ${clock(now - opened)}`;
  title.append(el("span", `live-side ${p.side}`, p.side === "long" ? "做多" : "做空"), el("span", null, NAMES[p.market]), el("span", "live-sub", status));
  const big = el("div", `live-r ${r > 0 ? "up" : r < 0 ? "down" : ""}`, p.pending ? "等待成交" : r == null ? "—" : `${signed(r, 2)}R`);
  if (p.pending) big.classList.add("wait");
  const sub = el("div", "live-sub", pct == null ? "" : `${signed(pct, 2)}% · ${closed ? `出場 ${fmt(p.exit)}` : `現價 ${fmt(price)}`}`);
  const dl = el("dl", "live-levels");
  const row = (label, value, cls) => dl.append(el("dt", null, label), el("dd", cls, value));
  row("進場", fmt(p.entry));
  row("停損", p.currentStop !== p.stop ? `${fmt(p.currentStop)}（原 ${fmt(p.stop)}）` : fmt(p.currentStop), "stop");
  p.targets.forEach((t, i) => row(p.targets.length > 1 ? `目標 ${i + 1}` : "目標", fmt(t), "target"));
  const parts = [title, big, sub, dl];
  if (p.note) parts.push(el("p", "live-note", replay ? `開單邏輯：${p.note}` : p.note));
  box.replaceChildren(...parts);
}

// ---- loop ----

const frame = () => {
  if (state.replay) replayTick();
  draw();
  renderPanel();
};
if (replayId && params.has("render")) {
  if (await startReplay(replayId)) {
    const { card, start, end } = state.replay;
    state.replay.paused = true;
    await document.fonts?.ready;
    window.liveRender = {
      start,
      end,
      openT: card.openT,
      exitT: card.exit?.t ?? end,
      seek(t) {
        state.replay.at = t;
        frame();
      },
    };
  }
} else if (replayId) {
  if (await startReplay(replayId)) setInterval(frame, 100);
} else {
  await pollPosition();
  setInterval(pollPosition, 2_000);
  setInterval(() => state.market && loadBars(state.market), 60_000);
  // A socket that goes quiet (a dropped network) is replaced.
  setInterval(() => {
    if (ws && Date.now() - lastMessage > 30_000) {
      const old = ws;
      connect();
      old.close();
    }
  }, 10_000);
  frame();
  setInterval(frame, 250);
}
document.fonts?.ready.then(() => state.market && frame());
