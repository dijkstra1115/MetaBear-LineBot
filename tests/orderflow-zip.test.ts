import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { zipEntry } from "../src/orderflow/zip";

const NAME = Buffer.from("BTCUSDT-aggTrades-2026-12-03.csv");

// A one-file archive as the exchanges publish it: local header, data, central directory.
function zip(content: Buffer, { method = 8, flags = 0, zip64 = false } = {}) {
  const data = method === 8 ? deflateRawSync(content) : content;
  const extra = zip64 ? Buffer.alloc(20) : Buffer.alloc(0);
  if (zip64) {
    extra.writeUInt16LE(0x0001, 0);
    extra.writeUInt16LE(16, 2);
    extra.writeBigUInt64LE(BigInt(content.length), 4);
    extra.writeBigUInt64LE(BigInt(data.length), 12);
  }
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(zip64 ? 0xffffffff : flags & 8 ? 0 : data.length, 18);
  local.writeUInt32LE(zip64 ? 0xffffffff : flags & 8 ? 0 : content.length, 22);
  local.writeUInt16LE(NAME.length, 26);
  local.writeUInt16LE(extra.length, 28);
  const central = Buffer.alloc(46 + NAME.length);
  central.writeUInt32LE(0x02014b50, 0);
  NAME.copy(central, 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  return Buffer.concat([local, NAME, extra, data, central, end]);
}

// The download in chunks of `size` bytes, counting how many were pulled.
function download(bytes: Buffer, size: number) {
  const seen = { chunks: 0 };
  let at = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(new Uint8Array(bytes.subarray(at, at + size)));
      at += size;
      seen.chunks++;
    },
  });
  return { stream, seen };
}

const text = async (s: ReadableStream<Uint8Array>) => Buffer.from(await new Response(s).arrayBuffer()).toString();

const csv = Buffer.from(
  ["agg_trade_id,price,quantity,first_trade_id,last_trade_id,transact_time,is_buyer_maker"]
    .concat(Array.from({ length: 5000 }, (_, i) => `${i},${(90_000 + (i % 97) * 0.1).toFixed(1)},0.00${i % 9},${i},${i},${1796342400000 + i * 7},${i % 2 ? "true" : "false"}`))
    .join("\n"),
);

test("a zip archive is inflated from chunks however the download splits it", async () => {
  for (const size of [1, 7, 31, 4096, 1 << 20]) {
    assert.equal(await text(await zipEntry(download(zip(csv), size).stream)), csv.toString(), `chunks of ${size}`);
  }
  assert.equal(await text(await zipEntry(download(zip(csv, { method: 0 }), 333).stream)), csv.toString(), "stored");
  assert.equal(await text(await zipEntry(download(zip(csv, { zip64: true }), 100).stream)), csv.toString(), "zip64");
});

// Stored, not deflated: Node's DecompressionStream reads ahead regardless of backpressure, while
// workerd's does not, and the reader is what this checks.
test("the archive is read as it is consumed, not buffered whole", async () => {
  const big = zip(Buffer.from(Array.from({ length: 200_000 }, (_, i) => `${i},${Math.sin(i)}`).join("\n")), { method: 0 });
  const { stream, seen } = download(big, 1024);
  const reader = (await zipEntry(stream)).getReader();
  await reader.read();
  const total = Math.ceil(big.length / 1024);
  assert.ok(seen.chunks < total / 4, `pulled ${seen.chunks} of ${total} chunks for the first output`);
  await reader.cancel();
});

test("a cut or unsupported archive fails the import instead of hanging", async () => {
  const whole = zip(csv);
  await assert.rejects(text(await zipEntry(download(whole.subarray(0, whole.length >> 1), 512).stream)));
  await assert.rejects(zipEntry(download(whole.subarray(0, 20), 512).stream), /cut short/);
  await assert.rejects(zipEntry(download(Buffer.from("not a zip at all, just text here....."), 512).stream), /not a zip/);
  await assert.rejects(zipEntry(download(zip(csv, { flags: 8 }), 512).stream), /no sizes/);
});
