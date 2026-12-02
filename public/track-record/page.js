// 實盤交易紀錄: one card per trade from cards.json (scripts/track-record/build-cards.mjs). Each card
// draws the trade on the real minutes around it and shows the point-group messages and the logic.

import { drawTrade, fmt, signed, taipei } from "./chart.js";

const SIDE = { long: "多", short: "空" };
const MATCH = { direct: "", likely: "，沒有點名，依時間與內容推定是這筆" };
const SOURCE = { Binance: "Binance 永續合約逐筆成交", BingX: "BingX 下單合約的 1 分鐘 K 線" };
const NAME = { GOLD: "黃金", BTC: "BTC", ETH: "ETH", SOL: "SOL" };

const at = (iso) => Date.parse(iso.replace(/\+08:00$/, ":00+08:00"));
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === "class" ? (n.className = v) : n.setAttribute(k, v);
  for (const k of kids) n.append(k);
  return n;
};

function render(card) {
  const posted = at(card.posted);
  const r = card.exit?.r ?? 0;
  const kind = r > 0 ? "win" : r < 0 ? "loss" : "even";
  const head = el(
    "header",
    { class: "tr-head" },
    el("span", { class: "tr-when" }, taipei(posted)),
    el("span", { class: "tr-title" }, `${NAME[card.symbol] ?? card.symbol} `, el("span", { class: `tr-side ${card.side}` }, SIDE[card.side] === "多" ? "做多" : "做空")),
    el("span", { class: `tr-badge ${kind}` }, card.exit ? `${card.exit.label} ${signed(card.exit.r, 2)}R · ${signed(card.exit.pct, 2)}%` : "持倉中"),
  );

  const canvas = el("canvas", { role: "img", "aria-label": `${NAME[card.symbol]} ${taipei(posted)} 的 K 線，標出進場 ${fmt(card.entry)}、停損 ${fmt(card.stop)}、目標 ${fmt(card.legs.at(-1).target)}` });
  const levels = el(
    "div",
    { class: "tr-levels" },
    el("span", {}, "進場 ", el("b", {}, fmt(card.entry))),
    el("span", { class: "stop" }, "停損 ", el("b", {}, fmt(card.stop))),
    el("span", { class: "target" }, "目標 ", el("b", {}, card.targets.map(fmt).join(" / "))),
    ...(card.exit ? [el("span", {}, "出場 ", el("b", {}, `${fmt(card.exit.price)}（${taipei(card.exit.t, false)}）`))] : []),
  );
  const replay = el("a", { href: `/lab/orderflow/?case=${card.case}&m=${card.market}` }, "▶ 在訂單流實驗室重播");
  const figure = el("figure", { class: "tr-chart" }, canvas, levels, el("figcaption", {}, el("span", {}, `資料：${SOURCE[card.source] ?? card.source}`), replay));

  const feed = el("ol", { class: "tr-feed" }, ...card.timeline.map((m) => el("li", {}, el("time", {}, taipei(at(m.t), false)), el("span", {}, m.text))));
  const calls = el("section", {}, el("h3", {}, "點位群原文", el("small", {}, "開單當下公開")), feed);

  let logic;
  if (card.logic.length) {
    logic = el(
      "section",
      {},
      el("h3", {}, "開單邏輯", el("small", {}, card.logic.some((l) => l.source === "owner") ? "分析群原文與本人整理" : "分析群原文")),
      ...card.logic.map((l) => {
        const lt = at(l.t);
        // The owner's own notes were written long after the trade, so their date says nothing about timing.
        const when = l.source === "owner" ? "本人整理的開單理由" : lt > posted ? `開單後 ${taipei(lt)} 補充` : `${taipei(lt)} 開單前`;
        return el("blockquote", { class: "tr-quote" }, el("span", { class: "tr-meta" }, `${when}${MATCH[l.match] ?? ""}`), l.text);
      }),
      ...(card.drawn ? [el("div", { class: "tr-facts" }, ...drawnOf(card))] : card.marks?.lines.length ? [el("div", { class: "tr-facts" }, ...marksOf(card))] : []),
    );
  } else {
    logic = el(
      "section",
      { class: "tr-facts" },
      el("h3", {}, "開單邏輯"),
      el("p", { class: "tr-none" }, "當時沒有留下開單說明。"),
      el("h4", {}, "盤面紀錄"),
      el("p", {}, "以下依真實數據描述當時發生了什麼，不是開單理由。"),
      el("ul", {}, ...card.facts.map((f) => el("li", {}, f))),
      ...(card.drawn ? drawnOf(card) : []),
      ...(card.analysis ? analysisOf(card) : []),
    );
  }
  const text = el("div", { class: "tr-text" }, calls, logic, ...(card.notes.length ? [el("ul", { class: "tr-notes" }, ...card.notes.map((n) => el("li", {}, n)))] : []));
  const article = el("article", { class: "tr-card", id: card.id }, head, el("div", { class: "tr-body" }, figure, text));
  return { article, canvas };
}

let validation = null;

/** 事後分析: the LuxAlgo order blocks and FVGs the entry sat in, with how far the check can be trusted. */
function analysisOf(card) {
  const a = card.analysis;
  const ob = validation?.ob;
  const out = [el("h4", {}, "事後分析"), el("p", {}, "用 MetaBear 平常看的 LuxAlgo Smart Money Concepts（預設設定），檢查進場那一刻價格落在 1m、5m、15m、1h 的哪些區域。這是事後依數據比對，不是當時的開單理由。")];
  if (a.lines.length) {
    out.push(el("p", { class: "tr-lead-in" }, `進場價 ${fmt(card.entry)} 位於：`), el("ul", {}, ...a.lines.map((l) => el("li", {}, l)), ...(a.overlap ? [el("li", {}, a.overlap)] : [])));
  } else {
    out.push(el("ul", {}, el("li", {}, `程式沒有比對到訂單塊或 FVG。這不代表當時沒有理由${ob ? `：在寫下開單邏輯的單裡，程式只找到 ${ob.labelled} 個訂單塊中的 ${ob.found} 個` : ""}。`)));
  }
  if (a.historyDays < 5) out.push(el("p", {}, `這筆只取得進場前 ${a.historyDays} 天的 K 線，大時區的結構可能和當時圖上看到的不同。`));
  return out;
}

/** The chart's zones and levels as the owner's own screenshot of the setup showed them. */
function drawnOf(card) {
  const d = card.drawn;
  const gold = card.symbol === "GOLD";
  const shift = !gold ? "" : Math.abs(d.offset) < 0.3 ? "，和 BingX 幾乎沒有價差" : `，比 BingX ${d.offset > 0 ? "高" : "低"}約 ${fmt(Math.abs(d.offset))} 點，已對齊`;
  const items = [...d.zones, ...d.levels, ...d.lines].map((m) => m.label).filter(Boolean);
  return [
    el("h4", {}, "圖上標示"),
    el("p", {}, `依本人當時的 TradingView 截圖，把截圖上的區塊和價位畫回真實 K 線${gold ? `。截圖用的是 TradingView 的黃金差價合約${shift}` : ""}。位置是從截圖刻度讀出來的，可能差一兩個點。`),
    ...(items.length ? [el("ul", {}, ...items.map((t) => el("li", {}, t)))] : []),
  ];
}

/** The zones and levels the recorded logic names, as the same rules redraw them on the chart. */
function marksOf(card) {
  const m = card.marks;
  const out = [
    el("h4", {}, "圖上標示"),
    el("p", {}, "依上面開單邏輯提到的訂單塊、FVG 和被獵取的價位，用 LuxAlgo Smart Money Concepts（預設設定）在真實數據上重畫。程式找不到的照實寫出，可能和當時圖上看到的略有不同。"),
    el("ul", {}, ...m.lines.map((l) => el("li", {}, l))),
  ];
  if (m.historyDays < 5) out.push(el("p", {}, `這筆只取得進場前 ${m.historyDays} 天的 K 線，大時區的結構可能和當時圖上看到的不同。`));
  return out;
}

const RESULT = { win: "止盈", loss: "停損", breakeven: "保本", partial: "部分獲利" };
const OUTCOME = { win: "獲利", loss: "虧損", even: "保本" };
const outcomeOf = (r) => (r > 0 ? "win" : r < 0 ? "loss" : "even");
const SYMBOLS = ["GOLD", "BTC", "ETH", "SOL"];
const monthOf = (iso) => iso.slice(0, 7);
const monthName = (m) => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`;
const day = (d) => d.replaceAll("-", "/");

/** Trades with no chart: the group messages, why they could not be redrawn, and the result. */
function renderSkipped(list) {
  const entries = list
    .sort((a, b) => (b.posted ?? b.month).localeCompare(a.posted ?? a.month))
    .map((t) => ({
      el: el(
        "li",
        {},
        el("b", {}, `${t.posted ? taipei(at(t.posted)) : `${t.month.replace("-", "/")}（時間不明）`} ${NAME[t.symbol] ?? t.symbol} ${t.side === "long" ? "做多" : "做空"} · ${RESULT[t.result] ?? "結果不明"} ${signed(t.r, 2)}R`),
        el("span", { class: "tr-why" }, `沒有重畫：${t.reason}`),
        el("ol", { class: "tr-feed" }, ...t.timeline.map((m) => el("li", {}, el("time", {}, taipei(at(m.t), false)), el("span", {}, m.text)))),
      ),
      syms: t.symbol.split("+"),
      month: t.month,
      outcome: outcomeOf(t.r),
    }));
  const section = el("section", { class: "tr-card tr-skipped" }, el("header", { class: "tr-head" }, el("span", { class: "tr-title" }, "沒有圖的交易")), el("ul", {}, ...entries.map((e) => e.el)));
  return { section, entries };
}

/** The whole record in one block: every published trade counts, stops and breakevens included. */
function statsOf(st) {
  const stat = (value, label, cls = "") => el("div", { class: `tr-stat ${cls}` }, el("b", {}, value), el("small", {}, label));
  return el(
    "section",
    { class: "tr-stats", "aria-label": "四個月實盤挑戰統計" },
    el("p", { class: "tr-stats-title" }, `四個月實盤挑戰 · ${day(st.from)}–${day(st.to)}`),
    el(
      "div",
      { class: "tr-stats-row" },
      stat(`${signed(st.r, 2)}R`, "合計", st.r > 0 ? "up" : st.r < 0 ? "down" : ""),
      stat(`${st.winRate}%`, "勝率（不含保本）"),
      stat(String(st.trades), `筆：${st.wins} 勝 ${st.losses} 負 ${st.breakeven} 保本`),
    ),
    el(
      "p",
      { class: "tr-small" },
      `交易紀錄上的每一筆都算進去，停損的也算。R 依每張卡片的進出場計算${st.trades > st.charted ? `；${st.trades - st.charted} 筆沒有圖的單依交易紀錄的進場、停損與出場計算` : ""}。過去績效不代表未來，這是交易紀錄，不是投資建議。`,
    ),
  );
}

// An entry is a card or a trade with no chart: its symbols, month and outcome.
const VALUE = { s: (e) => e.syms, r: (e) => [e.outcome], m: (e) => [e.month] };
const fits = (e, state) => Object.keys(VALUE).every((k) => state[k] === "all" || VALUE[k](e).includes(state[k]));

/**
 * Symbol, result and month chips. The page opens on the newest month; ?s=gold&r=win&m=2026-01 picks
 * others (m=all is every month), and #<card id> opens that card's month.
 */
function filters(entries, linked, onChange) {
  const all = entries.flatMap((e) => e.syms);
  const symbols = [...SYMBOLS.filter((x) => all.includes(x)), ...new Set(all.filter((x) => !SYMBOLS.includes(x)))];
  const months = [...new Set(entries.map((e) => e.month))].sort().reverse();
  const q = new URLSearchParams(location.search);
  const state = { s: "all", r: "all", m: months[0] };
  const askedS = q.get("s")?.toUpperCase();
  if (symbols.includes(askedS)) state.s = askedS;
  if (Object.hasOwn(OUTCOME, q.get("r") ?? "")) state.r = q.get("r");
  const askedM = q.get("m");
  if (askedM === "all" || months.includes(askedM)) state.m = askedM;
  if (linked) {
    if (!linked.syms.includes(state.s)) state.s = "all";
    if (state.r !== linked.outcome) state.r = "all";
    if (state.m !== "all") state.m = linked.month;
  }
  // Symbol and result chips count every month, since picking one moves to a month that has it.
  const count = (st, key) => entries.filter((e) => fits(e, key === "m" ? st : { ...st, m: "all" })).length;

  const chips = [];
  const chip = (label, key, value) => {
    const n = el("small", {});
    const b = el("button", { type: "button", class: "tr-chip" }, label, n);
    b.addEventListener("click", () => {
      state[key] = value;
      if (key !== "m" && !entries.some((e) => fits(e, state))) state.m = months.find((m) => entries.some((e) => fits(e, { ...state, m }))) ?? "all";
      update(true);
    });
    chips.push({ b, n, key, value });
    return b;
  };
  const row = (label, ...items) => el("div", { class: "tr-filter-row" }, el("span", { class: "tr-filter-label" }, label), el("div", { class: "tr-chips" }, ...items));
  const summary = el("p", { class: "tr-count", "aria-live": "polite" });
  const bar = el(
    "nav",
    { class: "tr-filters", "aria-label": "篩選交易" },
    row("標的", chip("全部", "s", "all"), ...symbols.map((x) => chip(NAME[x] ?? x, "s", x))),
    row("結果", chip("全部", "r", "all"), ...Object.entries(OUTCOME).map(([k, label]) => chip(label, "r", k))),
    row("月份", chip("全部", "m", "all"), ...months.map((m) => chip(`${m.slice(0, 4)}/${m.slice(5)}`, "m", m))),
    summary,
  );

  function update(byUser) {
    for (const c of chips) {
      const n = count({ ...state, [c.key]: c.value }, c.key);
      c.n.textContent = String(n);
      c.b.setAttribute("aria-pressed", String(state[c.key] === c.value));
      c.b.disabled = n === 0;
    }
    const shown = onChange(state);
    const parts = [state.s === "all" ? "全部標的" : (NAME[state.s] ?? state.s), state.r === "all" ? "全部結果" : OUTCOME[state.r], state.m === "all" ? "全部月份" : monthName(state.m)];
    summary.textContent = `${parts.join(" · ")}：${shown} 筆`;
    if (!byUser) return;
    const p = new URLSearchParams();
    if (state.s !== "all") p.set("s", state.s.toLowerCase());
    if (state.r !== "all") p.set("r", state.r);
    if (state.m !== months[0]) p.set("m", state.m);
    const query = p.toString();
    history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
  }
  return { bar, update };
}

const box = document.getElementById("cards");
try {
  const res = await fetch("/track-record/cards.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(String(res.status));
  const { stats, cards, skipped = [], setupValidation } = await res.json();
  validation = setupValidation;
  const ob = validation?.ob;
  if (ob) {
    document.querySelector(".tr-intro")?.append(
      el("p", { class: "tr-small" }, `沒有留下開單說明的單附「事後分析」：用 LuxAlgo Smart Money Concepts 比對進場價落在哪些訂單塊或 FVG。先拿 ${validation.trades ?? ""} 筆有寫下開單邏輯的單驗證，程式找到其中提到的 ${ob.labelled} 個訂單塊中的 ${ob.found} 個；隨機挑的時間點也有約 ${Math.round(ob.baseRate * 100)}% 會落在訂單塊內，所以「符合」不等於當時就是這個理由。`),
    );
  }
  cards.sort((a, b) => b.posted.localeCompare(a.posted));
  // Every card is built once under its month's heading; the filters only hide and show them.
  const entries = [];
  const headings = new Map();
  for (const card of cards) {
    const month = monthOf(card.posted);
    if (!headings.has(month)) {
      const h = el("h2", { class: "tr-month" }, monthName(month));
      headings.set(month, h);
      box.append(h);
    }
    const { article, canvas } = render(card);
    box.append(article);
    entries.push({ el: article, canvas, card, id: card.id, syms: [card.symbol], month, outcome: outcomeOf(card.exit?.r ?? 0) });
  }
  const noChart = skipped.length ? renderSkipped(skipped) : null;
  if (noChart) {
    box.append(noChart.section);
    entries.push(...noChart.entries);
  }

  // Only cards on screen are drawn; hidden ones have no size.
  const redraw = () => entries.forEach(({ canvas, card }) => canvas?.clientWidth && drawTrade(canvas, card));
  const linked = entries.find((e) => e.id && e.id === decodeURIComponent(location.hash.slice(1)));
  const { bar, update } = filters(entries, linked, (state) => {
    const months = new Set();
    let shown = 0;
    for (const e of entries) {
      e.el.hidden = !fits(e, state);
      if (!e.el.hidden) {
        shown++;
        if (e.canvas) months.add(e.month);
      }
    }
    for (const [m, h] of headings) h.hidden = !months.has(m);
    if (noChart) noChart.section.hidden = noChart.entries.every((e) => e.el.hidden);
    redraw();
    return shown;
  });
  if (stats) box.before(statsOf(stats));
  box.before(bar);
  update(false);
  if (linked) linked.el.scrollIntoView();
  let pending = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(redraw);
  });
  document.fonts?.ready.then(redraw);
} catch (err) {
  box.textContent = `交易紀錄載入失敗（${err.message}），請重新整理。`;
}
