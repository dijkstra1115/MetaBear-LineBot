// Homepage: the point group's trades whose opening logic is written out most fully, stops included,
// each drawn on its real minutes and linking to its card on /track-record/. Data:
// /track-record/featured.json from scripts/track-record/build-cards.mjs (picks in data/track-record/featured.json).
import { drawTrade, signed, taipei } from "../public/track-record/chart.js";

const NAME = { GOLD: "黃金", BTC: "BTC", ETH: "ETH", SOL: "SOL" };
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export async function initRecordWall({ onBuilt }) {
  const wall = document.querySelector("[data-record-wall]");
  if (!wall) return;
  let data;
  try {
    const res = await fetch("/track-record/featured.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
  } catch {
    wall.hidden = true; // the link to the full record below still works
    return;
  }
  // The whole challenge in one heading: every trade in the record counts, stops included.
  const head = document.querySelector("[data-record-stats]");
  const st = data.stats;
  if (head && st) {
    const day = (d) => d.replaceAll("-", "/");
    const title = el("h3", "record-title");
    // The numbers stay on one line; the name wraps above them on narrow columns.
    const numbers = el("span", "record-numbers");
    numbers.append(el("b", st.r >= 0 ? "up" : "down", `${signed(st.r, 2)}R`), document.createTextNode(" · 勝率 "), el("b", null, `${st.winRate}%`));
    title.append("四個月實盤挑戰 ", numbers);
    head.append(
      title,
      el("p", "record-counts", `${day(st.from)}–${day(st.to)} · ${st.trades} 筆：${st.wins} 勝 ${st.losses} 負 ${st.breakeven} 保本（勝率不含保本）`),
      el("p", "record-pick", `下面是開單邏輯寫得最完整的 ${data.cards.length} 筆，照邏輯挑、不看結果，停損與保本照樣放；上面的成績算全部 ${st.trades} 筆。`),
    );
    head.hidden = false;
  }
  const drawn = [];
  for (const card of data.cards) {
    const openT = Date.parse(card.posted.replace(/\+08:00$/, ":00+08:00"));
    const r = card.exit?.r ?? 0;
    const result = card.exit ? `${card.exit.label} ${signed(r, 2)}R` : "持倉中";
    const name = `${NAME[card.symbol] ?? card.symbol} ${card.side === "long" ? "做多" : "做空"}`;
    const li = el("li", "record-item");
    li.setAttribute("data-reveal", "");
    const link = el("a", "record-card mb-spot");
    link.href = `/track-record/?m=${card.posted.slice(0, 7)}#${card.id}`;
    link.setAttribute("aria-label", `${taipei(openT)} ${name}，${result}，看這筆的完整紀錄`);
    const canvas = el("canvas", "record-chart");
    canvas.setAttribute("aria-hidden", "true");
    const body = el("span", "record-body");
    body.append(
      el("span", "case-meta mb-mono", taipei(openT).slice(5)),
      el("strong", "case-tag", name),
      el("b", `record-result ${r > 0 ? "win" : r < 0 ? "loss" : "even"}`, result),
      el("span", "record-logic", card.logic ? `開單邏輯：${card.logic}` : "當時沒有留下開單說明"),
    );
    link.append(canvas, body);
    li.append(link);
    wall.append(li);
    drawn.push([canvas, card]);
  }
  const redraw = () => drawn.forEach(([canvas, card]) => canvas.clientWidth && drawTrade(canvas, card, { compact: true }));
  redraw();
  let pending = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(redraw);
  });
  document.fonts?.ready.then(redraw);
  onBuilt?.(wall);
}
