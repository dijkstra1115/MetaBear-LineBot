import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const json = async (file) => JSON.parse(await readFile(file, "utf8"));

test("the homepage feed is the three newest trades of the record, as they are", async () => {
  const { cards } = await json("public/track-record/cards.json");
  const latest = await json("public/track-record/latest.json");
  const newest = [...cards].sort((a, b) => b.posted.localeCompare(a.posted)).slice(0, 3);
  assert.equal(latest.total, cards.length);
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
});
