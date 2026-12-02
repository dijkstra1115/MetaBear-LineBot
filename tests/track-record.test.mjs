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

test("the homepage feed is the record's totals and the picked trades, as they are, stops included", async () => {
  const { stats, cards } = await json("public/track-record/cards.json");
  const { ids } = await json("data/track-record/featured.json");
  const feed = await json("public/track-record/featured.json");
  assert.deepEqual(feed.stats, stats);
  assert.deepEqual(
    feed.cards.map((c) => c.id),
    ids,
  );
  for (const c of feed.cards) {
    const card = cards.find((x) => x.id === c.id);
    assert.deepEqual(c.exit, card.exit, c.id);
    assert.deepEqual(c.bars, card.bars, c.id);
    assert.equal(c.logic, card.logic[0].text, c.id);
  }
  // Picked by the logic, not the result: the six must not all be wins.
  assert.ok(feed.cards.some((c) => (c.exit?.r ?? 0) <= 0));
});

test("the homepage section is the point group's challenge alone; strategy replays live in the academy", async () => {
  const html = await readFile("public/index.html", "utf8");
  const section = html.match(/<section[^>]*id="cases"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.doesNotMatch(html, /data-case-wall|data-case-player/);
  assert.match(section, /data-record-wall/);
  assert.match(section, /data-record-stats/);
  assert.match(section, /過去績效不代表未來/);
  for (const page of ["public/orderflow/courses.html", "public/orderflow/index.html"]) {
    const academy = await readFile(page, "utf8");
    assert.match(academy, /id="strategy-replays"[\s\S]*data-case-wall[\s\S]*data-case-player/, page);
    assert.match(academy, /src="\/js\/academy-cases\.js"/, page);
    assert.match(academy, /href="\/case-wall\.css"/, page);
  }
});
