// The live-stream position (/live/ on the public site): the owner opens, moves and closes it from
// the desk; the stream page reads it from the public /api/live/position and draws it on BingX's
// real-time price. P&L is shown only in R and price %, never in money or leverage.
import { choice, HttpError, json, readJson, textField } from "./http";
import { audit, now } from "./db";
import { staffIdentity } from "./auth";
import { MARKETS, REPLAY_MARKETS } from "../public/lab/orderflow/markets.js";

const LIVE_MARKETS = ["btc", "eth", "sol", "xau"] as const;
type LiveMarket = (typeof LIVE_MARKETS)[number];
const BINGX_SYMBOL: Record<LiveMarket, string> = {
  btc: MARKETS.btc.bingx,
  eth: MARKETS.eth.bingx,
  sol: REPLAY_MARKETS.sol.bingx,
  xau: REPLAY_MARKETS.xau.bingx,
};
const BINGX_REST = "https://open-api.bingx.com";
const KLINE_LIMIT = 240;
const MAX_TARGETS = 3;

type Row = {
  id: string;
  market: LiveMarket;
  side: "long" | "short";
  entry: number;
  stop: number;
  current_stop: number;
  targets: string;
  stop_moves: string;
  note: string;
  opened_at: string;
  closed_at: string | null;
  exit_price: number | null;
  r: number | null;
};

const view = (row: Row) => ({
  id: row.id,
  market: row.market,
  symbol: BINGX_SYMBOL[row.market],
  side: row.side,
  entry: row.entry,
  stop: row.stop,
  currentStop: row.current_stop,
  targets: JSON.parse(row.targets) as number[],
  stopMoves: JSON.parse(row.stop_moves) as { t: string; stop: number }[],
  note: row.note,
  openedAt: row.opened_at,
  closedAt: row.closed_at,
  exit: row.exit_price,
  r: row.r,
});

function price(value: unknown, label: string): number {
  const n = typeof value === "string" ? Number(value.replaceAll(",", "").trim()) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0 || n > 10_000_000)
    throw new HttpError(400, `${label}請填正確的價格`);
  return n;
}

/** R of a close: the move from entry over the distance to the stop at entry. */
export const rOf = (side: "long" | "short", entry: number, stop: number, exit: number) =>
  Math.round((((side === "long" ? 1 : -1) * (exit - entry)) / Math.abs(entry - stop)) * 100) / 100;

const latest = (db: D1Database) =>
  db.prepare("SELECT * FROM live_positions ORDER BY opened_at DESC LIMIT 1").first<Row>();

// Every viewer polls these, so each answer is shared from the edge cache for a moment instead of
// reading D1 or calling BingX per request.
// The key holds only what a route reads, so extra query parameters cannot skip the cache.
async function cached(keyUrl: string, ctx: ExecutionContext, maxAge: number, load: () => Promise<Response>) {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const key = new Request(keyUrl, { method: "GET" });
  const hit = await cache?.match(key);
  if (hit) return hit;
  const res = await load();
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", `public, max-age=${maxAge}`);
  out.headers.set("X-Content-Type-Options", "nosniff");
  if (res.ok && cache) ctx.waitUntil(cache.put(key, out.clone()));
  return out;
}

/** GET /api/live/position and /api/live/klines?m=btc, public and read-only. */
export async function livePublicApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== "GET") throw new HttpError(405, "只接受 GET");
  const url = new URL(request.url);
  if (url.pathname === "/api/live/position")
    return cached(`${url.origin}/api/live/position`, ctx, 2, async () => {
      const row = await latest(env.DB);
      return json({ position: row ? view(row) : null, at: Date.now() });
    });
  if (url.pathname === "/api/live/klines") {
    const market = choice(url.searchParams.get("m") ?? "", LIVE_MARKETS);
    // BingX's REST API refuses requests from the browser (CORS), so its 1-minute history comes
    // through here; the stream page takes the live minutes from BingX's WebSocket.
    return cached(`${url.origin}/api/live/klines?m=${market}`, ctx, 15, async () => {
      const res = await fetch(`${BINGX_REST}/openApi/swap/v3/quote/klines?symbol=${BINGX_SYMBOL[market]}&interval=1m&limit=${KLINE_LIMIT}`);
      const body = res.ok ? ((await res.json()) as { code?: number; data?: { time: number; open: string; high: string; low: string; close: string }[] }) : null;
      if (!body || body.code !== 0 || !Array.isArray(body.data)) {
        console.error(JSON.stringify({ event: "live.klines.failed", market, status: res.status }));
        throw new HttpError(502, "暫時拿不到 K 線，請稍後再試");
      }
      const bars = body.data
        .map((k) => [Number(k.time), Number(k.open), Number(k.high), Number(k.low), Number(k.close)])
        .filter((b) => b.every(Number.isFinite))
        .sort((a, b) => a[0] - b[0]);
      return json({ market, symbol: BINGX_SYMBOL[market], bars });
    });
  }
  throw new HttpError(404, "找不到此功能");
}

/** /api/desk/live: the owner's controls. GET the latest position, POST to open, PATCH to move the stop or close. */
export async function liveDeskApi(request: Request, env: Env): Promise<Response> {
  const identity = await staffIdentity(request, env);
  if (identity.role !== "admin") throw new HttpError(403, "只有管理員可以操作直播倉位");
  const path = new URL(request.url).pathname;
  if (path === "/api/desk/live" && request.method === "GET") {
    const row = await latest(env.DB);
    return json({ position: row ? view(row) : null, markets: LIVE_MARKETS });
  }
  if (path === "/api/desk/live" && request.method === "POST") {
    const data = await readJson(request);
    const market = choice(data.market, LIVE_MARKETS);
    const side = choice(data.side, ["long", "short"] as const);
    const entry = price(data.entry, "進場");
    const stop = price(data.stop, "停損");
    const dir = side === "long" ? 1 : -1;
    if (dir * (entry - stop) <= 0) throw new HttpError(400, side === "long" ? "做多的停損要低於進場價" : "做空的停損要高於進場價");
    const rawTargets = Array.isArray(data.targets) ? data.targets : [];
    if (rawTargets.length > MAX_TARGETS) throw new HttpError(400, `目標最多 ${MAX_TARGETS} 個`);
    const targets = rawTargets.map((t) => price(t, "目標"));
    if (targets.some((t) => dir * (t - entry) <= 0)) throw new HttpError(400, side === "long" ? "做多的目標要高於進場價" : "做空的目標要低於進場價");
    targets.sort((a, b) => dir * (a - b));
    const note = textField(data.note, 60);
    if (/[\n\r]/.test(note)) throw new HttpError(400, "備註請寫在同一行");
    const id = crypto.randomUUID();
    const opened = now();
    // One open position at a time: the insert only happens when none is open.
    const inserted = await env.DB.prepare(
      `INSERT INTO live_positions(id,market,side,entry,stop,current_stop,targets,note,opened_at,opened_by)
       SELECT ?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM live_positions WHERE closed_at IS NULL)`,
    )
      .bind(id, market, side, entry, stop, stop, JSON.stringify(targets), note, opened, identity.email)
      .run();
    if (!inserted.meta.changes) throw new HttpError(409, "還有一筆直播倉位沒有平倉，請先平倉");
    await audit(env.DB, null, "live.open", { id, market, side, entry, stop, targets, by: identity.email });
    const row = await env.DB.prepare("SELECT * FROM live_positions WHERE id=?").bind(id).first<Row>();
    return json({ position: view(row!) }, 201);
  }
  const match = path.match(/^\/api\/desk\/live\/([0-9a-f-]{36})$/);
  if (!match || request.method !== "PATCH") throw new HttpError(404, "找不到此功能");
  const row = await env.DB.prepare("SELECT * FROM live_positions WHERE id=?").bind(match[1]).first<Row>();
  if (!row) throw new HttpError(404, "找不到這筆直播倉位");
  if (row.closed_at) throw new HttpError(409, "這筆已經平倉了");
  const data = await readJson(request);
  if (data.exit !== undefined) {
    const exit = price(data.exit, "出場");
    const r = rOf(row.side, row.entry, row.stop, exit);
    await env.DB.prepare("UPDATE live_positions SET closed_at=?,exit_price=?,r=? WHERE id=? AND closed_at IS NULL")
      .bind(now(), exit, r, row.id)
      .run();
    await audit(env.DB, null, "live.close", { id: row.id, exit, r, by: identity.email });
  } else {
    const stop = price(data.stop, "停損");
    const moves = [...(JSON.parse(row.stop_moves) as { t: string; stop: number }[]), { t: now(), stop }];
    await env.DB.prepare("UPDATE live_positions SET current_stop=?,stop_moves=? WHERE id=? AND closed_at IS NULL")
      .bind(stop, JSON.stringify(moves), row.id)
      .run();
    await audit(env.DB, null, "live.stop", { id: row.id, stop, by: identity.email });
  }
  const updated = await env.DB.prepare("SELECT * FROM live_positions WHERE id=?").bind(row.id).first<Row>();
  return json({ position: view(updated!) });
}
