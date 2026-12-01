// Absolute offsets. `start` is the first byte still kept. A reader that asks
// for something older than `start` gets `trimmed` and continues from the tail.
export type ByteLog = {
  start: number;
  chunks: Uint8Array[];
  size: number;
};

export function createByteLog(): ByteLog {
  return { start: 0, chunks: [], size: 0 };
}

export function byteLogEnd(log: ByteLog): number {
  return log.start + log.size;
}

// Drops whole chunks from the front once the log is over `cap`, and always
// keeps the newest chunk so a single large write is not discarded on arrival.
export function appendBytes(log: ByteLog, data: Uint8Array, cap: number): { offset: number; next: number } {
  const offset = byteLogEnd(log);
  if (data.byteLength === 0) {
    return { offset, next: offset };
  }
  log.chunks.push(data);
  log.size += data.byteLength;
  while (log.chunks.length > 1 && log.size > cap) {
    const first = log.chunks.shift();
    if (!first) {
      break;
    }
    log.size -= first.byteLength;
    log.start += first.byteLength;
  }
  return { offset, next: offset + data.byteLength };
}

export function readBytes(log: ByteLog, offset: number, max: number): { data: Uint8Array; next: number; trimmed: boolean } {
  const end = byteLogEnd(log);
  const trimmed = offset < log.start;
  const from = trimmed ? log.start : offset;
  if (max <= 0 || from >= end) {
    return { data: new Uint8Array(), next: end, trimmed };
  }
  const pieces: Uint8Array[] = [];
  let cursor = log.start;
  let remaining = max;
  for (const chunk of log.chunks) {
    const chunkEnd = cursor + chunk.byteLength;
    if (chunkEnd > from && remaining > 0) {
      const startAt = Math.max(from, cursor) - cursor;
      const take = Math.min(chunk.byteLength - startAt, remaining);
      pieces.push(chunk.subarray(startAt, startAt + take));
      remaining -= take;
    }
    cursor = chunkEnd;
    if (remaining === 0) {
      break;
    }
  }
  const copied = max - remaining;
  return { data: concatBytes(pieces), next: from + copied, trimmed };
}

function concatBytes(pieces: Uint8Array[]): Uint8Array {
  if (pieces.length === 0) {
    return new Uint8Array();
  }
  if (pieces.length === 1) {
    return pieces[0] ?? new Uint8Array();
  }
  const size = pieces.reduce((sum, piece) => sum + piece.byteLength, 0);
  const out = new Uint8Array(size);
  let cursor = 0;
  for (const piece of pieces) {
    out.set(piece, cursor);
    cursor += piece.byteLength;
  }
  return out;
}
