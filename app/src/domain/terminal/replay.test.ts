import { describe, expect, test } from "bun:test";
import { appendBytes, createByteLog, readBytes } from "./replay.ts";

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const plain = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe("terminal replay", () => {
  test("reads across chunks and reports the next offset", () => {
    const log = createByteLog();
    appendBytes(log, text("hello "), 100);
    appendBytes(log, text("there"), 100);
    const all = readBytes(log, 0, 100);
    expect(plain(all.data)).toBe("hello there");
    expect(all.next).toBe("hello there".length);
    expect(all.trimmed).toBe(false);
    const tail = readBytes(log, 6, 100);
    expect(plain(tail.data)).toBe("there");
    expect(tail.next).toBe(11);
  });

  test("drops the oldest chunk once the cap is passed and tells a late reader", () => {
    const log = createByteLog();
    appendBytes(log, text("aaaa"), 6);
    appendBytes(log, text("bbbb"), 6);
    expect(log.start).toBe(4);
    const late = readBytes(log, 0, 100);
    expect(late.trimmed).toBe(true);
    expect(plain(late.data)).toBe("bbbb");
    expect(late.next).toBe(8);
    const caughtUp = readBytes(log, 8, 100);
    expect(plain(caughtUp.data)).toBe("");
    expect(caughtUp.next).toBe(8);
    expect(caughtUp.trimmed).toBe(false);
  });
});
