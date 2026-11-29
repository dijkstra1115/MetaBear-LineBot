import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const json = async (file) => JSON.parse(await readFile(file, "utf8"));

test("only trades in the trading record are published, as cards or replay cases", async () => {
  const { trades } = await json("data/track-record/trades.json");
  const inRecord = new Set(trades.filter((t) => t.csv).map((t) => t.id));
  const { cards, skipped } = await json("public/track-record/cards.json");
  for (const c of [...cards, ...skipped]) assert.ok(inRecord.has(c.id), c.id);
  for (const file of (await readdir("public/lab/orderflow/cases")).filter((f) => /^t-.*\.json$/.test(f) && !f.endsWith(".data.json"))) {
    const { trade } = await json(`public/lab/orderflow/cases/${file}`);
    if (trade) assert.ok(inRecord.has(trade), file);
  }
  assert.equal(cards.length + skipped.length, inRecord.size);
});

test("the record's totals count every published trade, stops and breakevens included", async () => {
  const { stats, cards, skipped } = await json("public/track-record/cards.json");
  const rs = [...cards.map((c) => c.exit?.r ?? 0), ...skipped.map((t) => t.r)];
  const wins = rs.filter((r) => r > 0).length;
  const losses = rs.filter((r) => r < 0).length;
  assert.equal(stats.trades, rs.length);
  assert.equal(stats.wins, wins);
  assert.equal(stats.losses, losses);
  assert.equal(stats.breakeven, rs.length - wins - losses);
  assert.equal(stats.r, Math.round(rs.reduce((a, r) => a + r, 0) * 100) / 100);
  assert.equal(stats.winRate, Math.round((1000 * wins) / (wins + losses)) / 10);
});

test("the homepage feed is the record's totals and its three newest trades, as they are", async () => {
  const { stats, cards } = await json("public/track-record/cards.json");
  const latest = await json("public/track-record/latest.json");
  const newest = [...cards].sort((a, b) => b.posted.localeCompare(a.posted)).slice(0, 3);
  assert.deepEqual(latest.stats, stats);
  assert.deepEqual(
    latest.cards.map((c) => c.id),
    newest.map((c) => c.id),
  );
  for (const [i, c] of latest.cards.entries()) {
    assert.deepEqual(c.exit, newest[i].exit, c.id);
    assert.deepEqual(c.bars, newest[i].bars, c.id);
  }
});

test("the homepage shows strategy replays and the point group's trades side by side", async () => {
  const html = await readFile("public/index.html", "utf8");
  const section = html.match(/<section[^>]*id="cases"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.match(section, /data-case-wall/);
  assert.match(section, /data-record-wall/);
  assert.match(section, /data-record-stats/);
  assert.match(section, /過去績效不代表未來/);
});
