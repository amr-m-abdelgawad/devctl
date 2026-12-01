import { Terminal } from "@xterm/headless";
import { describe, expect, test } from "bun:test";
import { paintTerminal } from "./terminal-paint.ts";

describe("terminal paint", () => {
  test("uses the normal ANSI green and a truecolor cell", async () => {
    const term = new Terminal({ cols: 16, rows: 2, allowProposedApi: true });
    await new Promise<void>((resolve) => {
      term.write("\x1b[32mG\x1b[0m\x1b[38;2;10;20;30mT\x1b[0m\x1b[1;36mC\x1b[0m\x1b[36mD\x1b[0m", () => resolve());
    });
    const spans = paintTerminal(term, { defaultFg: "#eeeeee", defaultBg: "#000000" })[0]?.spans ?? [];
    expect(spans.some((span) => span.text.includes("G") && span.fg === "#4e9a06")).toBe(true);
    expect(spans.some((span) => span.text.includes("T") && span.fg === "#0a141e")).toBe(true);
    expect(spans.some((span) => span.text.includes("C") && span.fg === "#34e2e2")).toBe(true);
    expect(spans.some((span) => span.text.includes("D") && span.fg === "#06989a")).toBe(true);
    term.dispose();
  });
});
