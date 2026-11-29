import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the live-stream page stays out of search, says it is not advice, and shows P&L only in R and %", async () => {
  const html = await readFile("public/live/index.html", "utf8");
  assert.match(html, /<meta name="robots" content="noindex"/);
  assert.match(html, /非投資建議/);
  assert.match(html, /<script src="\/live\/live\.js" type="module"><\/script>/);
  assert.doesNotMatch(html, /<script>|style="/, "CSP: no inline scripts or styles");
  const js = await readFile("public/live/live.js", "utf8");
  // The positions the page reads carry no size, money or leverage, and it prints none.
  assert.doesNotMatch(js, /leverage|USDT 損益|\$\{.*\}U\b/, "no money or leverage on screen");
  assert.match(js, /\/api\/live\/position/);
  assert.match(js, /\/api\/live\/klines\?m=/);
});

test("the desk's live panel only drives the stream, and says so", async () => {
  const html = await readFile("public/desk.html", "utf8");
  const panel = html.match(/<section id="live-panel"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(panel, /不會發 LINE/);
  assert.match(panel, /href="\/live\/"/);
});

// The trades suggested for a test stream (docs/LIVE-STREAM.md): logic on record, and the zones it
// names found again in the data.
const DEMO = ["2025-12-30-gold-long", "2025-12-16-gold-short", "2026-01-07-gold-long"];

test("a replayed trade ends at the track record's own result, and shows nothing before it was posted", async () => {
  const { partial, postedT, replayPosition } = await import("../public/live/replay.js");
  const { cards } = JSON.parse(await readFile("public/track-record/cards.json", "utf8"));
  for (const id of DEMO) {
    const card = cards.find((c) => c.id === id);
    assert.ok(card?.logic.length, `${id}: logic on record`);
    assert.ok(card.marks?.zones.length, `${id}: zones found`);
    assert.equal(replayPosition(card, Math.min(postedT(card), card.openT) - 1), null, id);
    const before = replayPosition(card, card.openT - 1);
    if (before) assert.equal(before.pending, true, id);
    const open = replayPosition(card, card.openT);
    assert.equal(open.pending, false, id);
    assert.equal(open.closedAt, null, id);
    const closed = replayPosition(card, card.exit.t);
    assert.equal(closed.r, card.exit.r, id);
    assert.equal(closed.exit, card.exit.price, id);
  }
  // A minute's path stays inside its bar and reaches the close at the end.
  for (const bar of [[0, 10, 14, 8, 12], [0, 12, 14, 8, 10]])
    for (let f = 0; f <= 1; f += 0.05) {
      const [, o, h, l, c] = partial(bar, f);
      assert.equal(o, bar[1]);
      assert.ok(h <= bar[2] && l >= bar[3] && c <= h && c >= l, `${bar} at ${f}`);
    }
  assert.ok(Math.abs(partial([0, 10, 14, 8, 12], 1)[4] - 12) < 0.01);
});
