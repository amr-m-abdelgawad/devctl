import { describe, expect, test } from "bun:test";
import { keyToPty } from "./terminal-keys.ts";

const decode = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes ?? new Uint8Array());

describe("task terminal keys", () => {
  test("maps typing, enter, arrows, and ctrl letters", () => {
    expect(decode(keyToPty({ name: "a", sequence: "a" }))).toBe("a");
    expect(Array.from(keyToPty({ name: "c", ctrl: true }) ?? [])).toEqual([3]);
    expect(Array.from(keyToPty({ name: "return" }) ?? [])).toEqual([13]);
    expect(decode(keyToPty({ name: "up" }))).toBe("\x1b[A");
    expect(decode(keyToPty({ name: "tab", shift: true }))).toBe("\x1b[Z");
  });

  test("holds ctrl+q back so the overlay can close", () => {
    expect(keyToPty({ name: "q", ctrl: true })).toBeUndefined();
  });
});
