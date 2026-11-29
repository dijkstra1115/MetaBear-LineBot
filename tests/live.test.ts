import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const adminToken = "test-admin-token-not-a-live-credential-123456";
let mf: Miniflare, db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
const bingxCalls: string[] = [];

const call = (path: string, method = "GET", body?: unknown, token: string | null = adminToken) =>
  mf.dispatchFetch("https://crm.test" + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Origin: "https://crm.test",
      "X-MetaBear-Request": "crm",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const open = (body: Record<string, unknown>) => call("/api/desk/live", "POST", { market: "xau", side: "long", entry: 4210, stop: 4200, targets: [4250, 4230], ...body });

before(async () => {
  const result = await build({ entryPoints: ["src/index.ts"], bundle: true, write: false, format: "esm", platform: "neutral", target: "es2022" });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: result.outputFiles[0].text,
      compatibilityDate: "2026-09-11",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: ["DB"],
      bindings: {
        ADMIN_TOKEN: adminToken,
        ADMIN_EMAIL: "owner@example.test",
        LINE_DELIVERY_MODE: "disabled",
        PUBLIC_BASE_URL: "https://crm.test",
        ENVIRONMENT: "development",
      },
      serviceBindings: { ASSETS: async () => new Response("<html></html>") },
      outboundService: async (request: Request) => {
        bingxCalls.push(request.url);
        assert.match(request.url, /^https:\/\/open-api\.bingx\.com\/openApi\/swap\/v3\/quote\/klines\?/);
        return Response.json({
          code: 0,
          data: [
            { time: 1795960860000, open: "4211", high: "4213", low: "4209", close: "4212" },
            { time: 1795960800000, open: "4208", high: "4212", low: "4207", close: "4211" },
          ],
        });
      },
    }),
  );
  db = await mf.getD1Database("DB");
  const sql = (
    await Promise.all(
      (await readdir("migrations"))
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => readFile("migrations/" + f, "utf8").then((s) => s.replaceAll("\r\n", "\n"))),
    )
  ).join("\n");
  await db.batch(
    sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => db.prepare(s)),
  );
});
after(async () => {
  await mf?.dispose();
});
beforeEach(async () => {
  bingxCalls.length = 0;
  await db.exec("DELETE FROM live_positions;");
});

test("the owner opens, moves and closes the live position; R counts from the stop at entry", async () => {
  let res = await open({});
  assert.equal(res.status, 201);
  const { position } = (await res.json()) as any;
  assert.equal(position.market, "xau");
  assert.equal(position.symbol, "NCCOGOLD2USD-USDT");
  assert.deepEqual(position.targets, [4230, 4250], "targets sort nearest first");
  assert.equal(position.closedAt, null);

  res = await open({ market: "btc", entry: 59000, stop: 58800, targets: [] });
  assert.equal(res.status, 409, "only one open position at a time");

  res = await call(`/api/desk/live/${position.id}`, "PATCH", { stop: 4210 });
  assert.equal(res.status, 200);
  const moved = ((await res.json()) as any).position;
  assert.equal(moved.currentStop, 4210);
  assert.equal(moved.stop, 4200, "the stop at entry still defines 1R");
  assert.equal(moved.stopMoves.length, 1);

  res = await call(`/api/desk/live/${position.id}`, "PATCH", { exit: "4,235" });
  const closed = ((await res.json()) as any).position;
  assert.equal(closed.exit, 4235);
  assert.equal(closed.r, 2.5);
  assert.ok(closed.closedAt);

  res = await call(`/api/desk/live/${position.id}`, "PATCH", { exit: 4240 });
  assert.equal(res.status, 409, "a closed position stays closed");
  assert.equal((await open({ side: "short", entry: 4240, stop: 4250, targets: [4220] })).status, 201, "the next one opens after the close");
});

test("levels must sit on the right side of the entry", async () => {
  for (const body of [{ stop: 4220 }, { targets: [4205] }, { side: "short" }, { entry: -1 }, { market: "doge" }, { targets: [4220, 4230, 4240, 4250] }]) {
    const res = await open(body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await db.prepare("SELECT count(*) AS n FROM live_positions").first<{ n: number }>())!.n, 0);
});

test("only staff can change the live position; anyone can read it, without the owner's email", async () => {
  assert.equal((await call("/api/desk/live", "GET", undefined, null)).status, 401);
  assert.equal((await open({}).then(() => call("/api/desk/live", "POST", { market: "btc" }, "wrong-token"))).status, 401);
  const res = await call("/api/live/position", "GET", undefined, null);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.doesNotMatch(text, /owner@example\.test/);
  const { position } = JSON.parse(text);
  assert.equal(position.side, "long");
  assert.match(res.headers.get("cache-control") ?? "", /max-age=2/);
  assert.equal((await call("/api/live/position", "POST", {}, null)).status, 405);
});

test("BingX 1-minute history comes through the backend, oldest first, for listed markets only", async () => {
  const res = await call("/api/live/klines?m=xau", "GET", undefined, null);
  assert.equal(res.status, 200);
  const data = (await res.json()) as any;
  assert.deepEqual(data.bars, [
    [1795960800000, 4208, 4212, 4207, 4211],
    [1795960860000, 4211, 4213, 4209, 4212],
  ]);
  assert.match(bingxCalls[0], /symbol=NCCOGOLD2USD-USDT&interval=1m&limit=240$/);
  assert.equal((await call("/api/live/klines?m=doge", "GET", undefined, null)).status, 400);
});
