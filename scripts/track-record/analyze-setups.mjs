// 事後分析 for the trades with no opening logic on record: which of the checks that held up in
// validate-setups.mjs (LuxAlgo order blocks, order blocks on two or more timeframes, FVGs) the
// entry price sat in when the trade opened. Sweeps and EQH/EQL are left out: at random minutes
// they fired about as often as at the recorded entries. The result is what the chart showed, not
// the reason the trade was taken; build-cards.mjs puts it on the cards with that wording.
//
// For the trades whose logic is on record it redraws what the logic names (the `draw` lists in
// data/track-record/setup-labels.json): the order blocks, FVGs, iFVGs and swept levels the same
// rules find, or a line saying they found none.
//
//   node scripts/track-record/validate-setups.mjs   # first: writes setup-validation.json
//   node scripts/track-record/analyze-setups.mjs    # writes data/track-record/setup-analysis.json
import { readFile, writeFile } from "node:fs/promises";
import { loadBars } from "./bars.mjs";
import { detectSetups, prepareSetups, setupsAt, zonesAt, TFS, MIN } from "./setups.mjs";

const HOUR = 60 * MIN;
const HISTORY = 12 * 24 * HOUR;
const TF = { 1: "1m", 5: "5m", 15: "15m", 60: "1h" };
const root = new URL("../../", import.meta.url);
const { cards } = JSON.parse(await readFile(new URL("public/track-record/cards.json", root), "utf8"));
const { totals, trades: validatedTrades } = JSON.parse(await readFile(new URL("data/track-record/setup-validation.json", root), "utf8"));
const { labels } = JSON.parse(await readFile(new URL("data/track-record/setup-labels.json", root), "utf8"));
const fmt = (p) => p.toLocaleString("en-US", { maximumFractionDigits: 2 });
const taipei = (t) => new Date(t + 8 * HOUR).toISOString();
const when = (t, ref) => (taipei(t).slice(0, 10) === taipei(ref).slice(0, 10) ? "" : `${taipei(t).slice(5, 10).replace("-", "/")} `) + taipei(t).slice(11, 16);

const out = {};
for (const card of cards.filter((c) => !c.logic.length)) {
  const m1 = await loadBars(card.symbol, card.source, card.openT - HISTORY, card.openT + MIN);
  const found = detectSetups(m1, { side: card.side, entry: card.entry, stop: card.stop, at: card.openT }).filter((f) => f.kind === "ob" || f.kind === "fvg");
  const bull = card.side === "long";
  const lines = [];
  for (const f of found) {
    const zone = `${fmt(f.lo)}～${fmt(f.hi)}`;
    lines.push(`${TF[f.tf]} ${bull ? "看漲" : "看跌"}${f.kind === "ob" ? "訂單塊" : " FVG"} ${zone}（${when(f.t, card.openT)} 那根 K 棒${f.kind === "ob" ? "" : "留下的缺口"}）`);
  }
  const obTfs = found.filter((f) => f.kind === "ob").map((f) => TF[f.tf]);
  const overlap = obTfs.length >= 2 ? `${obTfs.join("、")} 的訂單塊在進場價重疊。` : null;
  const days = m1.length ? (card.openT - m1[0].t) / 24 / HOUR : 0;
  out[card.id] = { zones: found.map(({ kind, tf, lo, hi, t }) => ({ kind, tf, lo, hi, t })), lines, overlap, historyDays: Math.round(days * 10) / 10 };
  console.log(card.id.padEnd(24), card.source.padEnd(7), `${days.toFixed(1)}d`, lines.length ? [...lines, overlap ?? ""].join(" ; ") : "—");
}
// Trades with logic on record: what the logic names, redrawn.
const NAME = { ob: "訂單塊", fvg: "FVG", ifvg: "iFVG" };
const logic = {};
for (const [id, label] of Object.entries(labels)) {
  if (!label.draw?.length) continue;
  const card = cards.find((c) => c.id === id);
  if (!card) throw new Error(`${id}: no card`);
  const m1 = await loadBars(card.symbol, card.source, card.openT - HISTORY, card.openT + MIN);
  const prep = prepareSetups(m1, [card.openT]);
  const q = { side: card.side, entry: card.entry, stop: card.stop, at: card.openT };
  const bull = card.side === "long";
  const risk = Math.abs(card.entry - card.stop);
  const zones = [];
  const lines = [];
  const seen = new Set();
  for (const spec of label.draw) {
    const [, kind, tfText, nText] = spec.match(/^(ob|fvg|ifvg|sweep)(?:@(\d+))?(?:x(\d+))?$/) ?? [];
    if (!kind) throw new Error(`${id}: bad draw spec ${spec}`);
    const tf = tfText ? Number(tfText) : null;
    if (kind === "sweep") {
      const sweeps = setupsAt(prep, q).filter((f) => f.kind === "sweep" && (tf == null || f.tf === tf));
      const s = sweeps.find((f) => f.eq && label.tags.includes("eq")) ?? sweeps[0];
      if (!s) {
        lines.push(`${tf ? `${TF[tf]} ` : ""}獵取流動性：程式沒有找到進場前被掃過又收回的${bull ? "低點" : "高點"}。`);
        continue;
      }
      zones.push({ kind, tf: s.tf, t: s.pivotT, t1: s.t, level: s.level, eq: s.eq });
      lines.push(`${TF[s.tf]} 獵取 ${when(s.pivotT, card.openT)} 的${s.eq ? (bull ? " EQL " : " EQH ") : bull ? "低點 " : "高點 "}${fmt(s.level)}（${when(s.t, card.openT)} 掃過後收回）`);
      continue;
    }
    const bias = kind === "ifvg" ? "" : bull ? "看漲" : "看跌";
    const label1 = kind === "ifvg" ? "iFVG" : `${bias}${kind === "ob" ? "" : " "}${NAME[kind]}`;
    let found = (tf ? [tf] : TFS).flatMap((t) => zonesAt(prep, q, kind, t));
    const inside = found.filter((z) => z.dist === 0);
    found = inside.length ? inside : found.slice(0, nText ? Number(nText) : 1);
    if (!found.length) {
      lines.push(`${tf ? `${TF[tf]} ` : ""}${label1}：程式在進場價到停損之間沒有找到。`);
      if (tf && kind === "ob") {
        const other = TFS.filter((t) => t !== tf).flatMap((t) => zonesAt(prep, q, kind, t)).filter((z) => z.dist === 0);
        found = other.slice(0, 1).map((z) => ({ ...z, other: true }));
      }
    }
    for (const z of found) {
      const key = `${z.kind}${z.tf}${z.lo}${z.hi}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const where = z.dist === 0 ? "進場價在區域內" : `進場價在區域${card.entry > z.hi ? "上方" : "下方"} ${(z.dist / risk).toFixed(1)}R`;
      const what = z.kind === "ifvg" ? `（原本的${bull ? "看跌" : "看漲"} FVG，被${bull ? "突破" : "跌破"}後反轉）` : z.filled ? "（進場前已被回補）" : "";
      zones.push({ kind: z.kind, tf: z.tf, t: z.t, lo: z.lo, hi: z.hi });
      lines.push(`${z.other ? "另外，" : ""}${TF[z.tf]} ${label1} ${fmt(z.lo)}～${fmt(z.hi)}${what}：${where}`);
    }
  }
  const days = m1.length ? (card.openT - m1[0].t) / 24 / HOUR : 0;
  logic[id] = { zones, lines, historyDays: Math.round(days * 10) / 10 };
  console.log(id.padEnd(24), `${days.toFixed(1)}d`, lines.join(" ; "));
}

const n = Object.keys(out).length;
const matched = Object.values(out).filter((a) => a.lines.length).length;
await writeFile(
  new URL("data/track-record/setup-analysis.json", root),
  JSON.stringify({ about: "Written by scripts/track-record/analyze-setups.mjs. After-the-fact chart checks, not trade reasons.", validation: totals, validatedTrades, trades: out, logic }, null, 2) + "\n",
);
console.log(`${matched}/${n} trades sat in an order block or FVG`);
