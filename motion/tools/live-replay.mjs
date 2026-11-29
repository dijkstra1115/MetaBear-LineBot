#!/usr/bin/env node
// A 9:16 social video from a track-record trade: the owner's camera clip in a strip on top (1080×560
// by default, under a third of the frame: the chart is the point) and the /live/ replay screen under it, from the trade's real 1-minute bars with the zones its
// logic names. The chart's clock is warped to fit the clip: quick up to the entry, slow around the
// entry and the exit, quick through the trade, then the result holds. Audio is the clip's.
//
//   node motion/tools/live-replay.mjs 2025-12-30-gold-long --cam clip.mp4   → motion/out/live-replay-<id>.mp4
//   node motion/tools/live-replay.mjs 2025-12-30-gold-long --seconds 40     → a preview with a placeholder on top
//   options: --cam-from 12 (seconds into the clip)  --seconds 40 (length; default the clip's, and a
//            shorter clip loops to fill it)  --cam-height 560 (pixels of the 1920 the clip gets)  --cam-y 0.6 (which part of a tall clip stays: 0 top, 1 bottom; a
//            selfie's face sits a little below the middle)  --lead 15
//            (minutes shown before the entry)  --zoom 2 (page pixels per CSS pixel: bigger type and
//            candles for phones)  --fps 30  --crf 18  --out path.mp4  --chart-only
import { createServer } from "node:http";
import { readFile, mkdir, rm, stat } from "node:fs/promises";
import { spawn, execSync, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const pub = join(root, "public");
const require = createRequire(join(root, "package.json"));
const MINUTE = 60_000;
const W = 1080;
const H = 1920;

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const flag = (name) => args.includes(`--${name}`);
const id = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!id) {
  console.error("usage: node motion/tools/live-replay.mjs <trade id> [--cam clip.mp4] [--seconds 40]");
  process.exit(1);
}
const fps = Number(opt("fps", 30));
const crf = opt("crf", "18");
const lead = Number(opt("lead", 15));
const cam = opt("cam");
const camFrom = Number(opt("cam-from", 0));
const zoom = Number(opt("zoom", 2));
const camY = Math.min(1, Math.max(0, Number(opt("cam-y", 0.6))));
const CAM = Math.round(Number(opt("cam-height", 560)) / 2) * 2;
const CHART = H - CAM;

const ffmpeg = process.env.FFMPEG ?? (() => {
  try {
    return require("ffmpeg-static");
  } catch {
    return "ffmpeg";
  }
})();
async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    const g = execSync("npm root -g").toString().trim();
    return createRequire(join(g, "noop.js"))("playwright");
  }
}
const run = (argv) =>
  new Promise((ok, fail) => {
    const p = spawn(ffmpeg, argv, { stdio: ["ignore", "inherit", "inherit"] });
    p.on("close", (code) => (code ? fail(new Error(`ffmpeg exited ${code}`)) : ok()));
  });

/** Length of a media file in seconds, from ffmpeg's own report. */
function durationOf(file) {
  let text = "";
  try {
    execFileSync(ffmpeg, ["-hide_banner", "-i", file], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    text = String(e.stderr ?? "");
  }
  const m = text.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!m) throw new Error(`cannot read the length of ${file}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml" };
function serve() {
  const server = createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (path.endsWith("/")) path += "index.html";
      const file = resolve(pub, "." + path);
      if (!file.startsWith(pub + sep)) throw new Error("outside");
      const body = await readFile(file);
      res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

/**
 * Video seconds → trade time. Fixed seconds go to the moments that matter (around the entry, around
 * the exit, a little after, a held last frame); the rest is shared by the run-up and the trade.
 */
function warp({ start, openT, exitT, end }, seconds) {
  const e0 = openT - 1.5 * MINUTE;
  let e1 = openT + MINUTE;
  let x0 = exitT - MINUTE;
  if (e1 > x0) e1 = x0 = Math.max(openT, (e1 + x0) / 2); // a short trade: one slow stretch
  const x1 = Math.min(end, exitT + 0.5 * MINUTE);
  const after = Math.min(end, exitT + 4 * MINUTE);
  const fixed = { entry: 5, exit: 4, after: 3, hold: 2 };
  const flex = Math.max(4, seconds - Object.values(fixed).reduce((a, b) => a + b, 0));
  const wPre = Math.max(0, e0 - start) ** 0.6;
  const wIn = Math.max(0, x0 - e1) ** 0.6;
  const pre = (flex * wPre) / (wPre + wIn || 1);
  const segs = [
    [start, e0, pre],
    [e0, e1, fixed.entry],
    [e1, x0, flex - pre],
    [x0, x1, fixed.exit],
    [x1, after, fixed.after],
    [after, after, fixed.hold],
  ].filter(([, , d]) => d > 0);
  const total = segs.reduce((a, s) => a + s[2], 0);
  return {
    total,
    at(v) {
      let t = 0;
      for (const [a, b, d] of segs) {
        if (v <= t + d) return a + ((b - a) * (v - t)) / d;
        t += d;
      }
      return after;
    },
  };
}

async function main() {
  const tmp = join(tmpdir(), `live-replay-${process.pid}`);
  await mkdir(tmp, { recursive: true });
  const outDir = join(root, "motion/out");
  const seconds = Number(opt("seconds", 0)) || (cam ? durationOf(cam) - camFrom : 40);
  const out = resolve(opt("out", join(outDir, cam ? `live-replay-${id}.mp4` : `drafts/live-replay-${id}-preview.mp4`)));
  await mkdir(dirname(out), { recursive: true });

  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: Math.round(W / zoom), height: Math.round(CHART / zoom) }, deviceScaleFactor: zoom });
    await page.goto(`${base}/live/index.html?replay=${encodeURIComponent(id)}&render&lead=${lead}`);
    await page.waitForFunction(() => window.liveRender, null, { timeout: 30_000 });
    const times = await page.evaluate(() => ({ start: liveRender.start, end: liveRender.end, openT: liveRender.openT, exitT: liveRender.exitT }));
    const clock = warp(times, seconds);
    const frames = Math.round(clock.total * fps);
    console.log(`${id}: ${clock.total.toFixed(1)} s, ${frames} frames`);

    // The chart half, frame by frame.
    const chart = join(tmp, "chart.mp4");
    const enc = spawn(ffmpeg, ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p", chart], { stdio: ["pipe", "inherit", "inherit"] });
    const encoded = new Promise((ok, fail) => enc.on("close", (code) => (code ? fail(new Error(`ffmpeg exited ${code}`)) : ok())));
    for (let i = 0; i < frames; i++) {
      await page.evaluate((t) => liveRender.seek(t), clock.at(i / fps));
      const jpg = await page.screenshot({ type: "jpeg", quality: 95 });
      if (!enc.stdin.write(jpg)) await new Promise((ok) => enc.stdin.once("drain", ok));
      if (i % (fps * 5) === 0) process.stdout.write(`\r  frame ${i}/${frames}`);
    }
    enc.stdin.end();
    await encoded;
    process.stdout.write(`\r  frame ${frames}/${frames}\n`);
    if (flag("chart-only")) {
      await run(["-y", "-loglevel", "error", "-i", chart, "-c", "copy", out]);
      console.log(`→ ${out}`);
      return;
    }

    // The top strip: the camera clip filled to its size, or a placeholder for previews.
    let top;
    if (cam) top = [...(clock.total > durationOf(cam) - camFrom ? ["-stream_loop", "-1"] : []), "-ss", String(camFrom), "-t", String(clock.total), "-i", cam];
    else {
      const still = join(tmp, "cam.png");
      await page.setViewportSize({ width: Math.round(W / zoom), height: Math.round(CAM / zoom) });
      await page.setContent(`<body style="margin:0;background:#0b131c;display:grid;place-items:center;height:${CAM / zoom}px;color:#73899c;font:600 ${44 / zoom}px 'Noto Sans TC',system-ui,sans-serif">這裡放露臉錄影</body>`);
      await page.screenshot({ path: still });
      top = ["-loop", "1", "-framerate", String(fps), "-t", String(clock.total), "-i", still];
    }
    await run([
      "-y", "-loglevel", "error", ...top, "-i", chart,
      "-filter_complex", `[0:v]scale=${W}:${CAM}:force_original_aspect_ratio=increase,crop=${W}:${CAM}:(iw-${W})/2:(ih-${CAM})*${camY},setsar=1,fps=${fps}[top];[top][1:v]vstack=inputs=2[v]`,
      "-map", "[v]", ...(cam ? ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "192k"] : []),
      "-t", String(clock.total), "-c:v", "libx264", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p", "-movflags", "+faststart", out,
    ]);
    console.log(`→ ${out} (${((await stat(out)).size / 1e6).toFixed(1)} MB)`);
  } finally {
    await browser.close();
    server.close();
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
