// The one file in a daily trade archive (Binance, OKX), inflated as it downloads. The local header
// that opens the archive gives the compressed size, so the file is never held whole: Binance's BTC
// file for 2026-12-03 was 120 MB, and buffering it reset the collector (128 MB per Durable Object)
// on every retry.

const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08; // general-purpose flag: sizes follow the data instead of the header
const ZIP64 = 0x0001;

type Entry = { method: number; size: number; start: number };

function concat(a: Uint8Array, b: Uint8Array) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** The first entry's header, or null while fewer bytes than it needs have arrived. */
function localHeader(buf: Uint8Array): Entry | null {
  if (buf.length < 30) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (v.getUint32(0, true) !== LOCAL) throw new Error("not a zip archive");
  const nameLen = v.getUint16(26, true);
  const extraLen = v.getUint16(28, true);
  const start = 30 + nameLen + extraLen;
  if (buf.length < start) return null;
  if (v.getUint16(6, true) & DESCRIPTOR) throw new Error("zip entry has no sizes in its header");
  const method = v.getUint16(8, true);
  if (method !== 0 && method !== 8) throw new Error(`zip method ${method} not supported`);
  let size = v.getUint32(18, true);
  if (size === 0xffffffff) {
    // Zip64: the 8-byte sizes sit in an extra field, uncompressed first, each only when its
    // header field is 0xFFFFFFFF.
    size = -1;
    for (let p = 30 + nameLen; p + 4 <= start; ) {
      const id = v.getUint16(p, true);
      const len = v.getUint16(p + 2, true);
      if (id === ZIP64) {
        const at = p + 4 + (v.getUint32(22, true) === 0xffffffff ? 8 : 0);
        if (at + 8 <= p + 4 + len) size = Number(v.getBigUint64(at, true));
        break;
      }
      p += 4 + len;
    }
    if (size < 0) throw new Error("zip64 entry without its size");
  }
  return { method, size, start };
}

/** The archive's first file, inflated, read from the download as it arrives. */
export async function zipEntry(body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  const reader = body.getReader();
  let pending: Uint8Array = new Uint8Array(0);
  let entry: Entry | null = null;
  try {
    while (!(entry = localHeader(pending))) {
      const { value, done } = await reader.read();
      if (done) throw new Error("zip archive cut short");
      pending = concat(pending, value);
    }
  } catch (err) {
    reader.cancel().catch(() => {});
    throw err;
  }
  pending = pending.subarray(entry.start);
  let left = entry.size;
  const data = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (left > 0 && !pending.length) {
        const { value, done } = await reader.read();
        if (done) throw new Error("zip archive cut short");
        pending = value;
      }
      if (left > 0) {
        const out = pending.subarray(0, Math.min(left, pending.length));
        pending = pending.subarray(out.length);
        left -= out.length;
        controller.enqueue(out);
      }
      // The central directory after the data is not needed.
      if (left === 0) {
        controller.close();
        reader.cancel().catch(() => {});
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return entry.method === 0 ? data : data.pipeThrough(new DecompressionStream("deflate-raw"));
}
