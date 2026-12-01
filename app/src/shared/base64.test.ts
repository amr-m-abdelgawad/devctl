import { describe, expect, test } from "bun:test";
import { decodeBase64, encodeBase64 } from "./base64.ts";

describe("base64", () => {
  test("round-trips empty, text, and a zero byte", () => {
    expect(encodeBase64(new Uint8Array())).toBe("");
    expect(decodeBase64("").byteLength).toBe(0);
    const bytes = new Uint8Array([0, 65, 255, 10]);
    expect(Array.from(decodeBase64(encodeBase64(bytes)))).toEqual([0, 65, 255, 10]);
  });
});
