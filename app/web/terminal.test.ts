import { describe, expect, test } from "bun:test";
import { parseTerminalLine, takeNdjsonLines } from "./terminal.ts";

describe("terminal stream parser", () => {
  test("splits complete lines and keeps a partial tail", () => {
    expect(takeNdjsonLines('{"b64":"a"}\n{"exit":0}\n')).toEqual({
      lines: ['{"b64":"a"}', '{"exit":0}'],
      rest: "",
    });
    expect(takeNdjsonLines('{"b64":"a"}\n{"ex')).toEqual({
      lines: ['{"b64":"a"}'],
      rest: '{"ex',
    });
  });

  test("reads output bytes and the exit status", () => {
    const data = parseTerminalLine(JSON.stringify({ b64: btoa("hi") }));
    expect(data.kind).toBe("data");
    if (data.kind === "data") {
      expect(new TextDecoder().decode(data.bytes)).toBe("hi");
    }
    expect(parseTerminalLine('{"exit":3}')).toEqual({ kind: "exit", code: 3 });
    expect(parseTerminalLine("not-json").kind).toBe("ignore");
  });
});
