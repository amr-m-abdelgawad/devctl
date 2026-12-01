import { describe, expect, test } from "bun:test";
import type { PtyHandle, PtyRuntime, PtySpec } from "../../ports/pty.ts";
import { decodeBase64 } from "../../shared/base64.ts";
import { TaskTerminals } from "./task-terminals.ts";

const encoder = new TextEncoder();

class FakePty implements PtyHandle {
  readonly pid = 7;
  readonly written: Uint8Array[] = [];
  private data: ((chunk: Uint8Array) => void) | undefined;
  private exit: ((code: number) => void) | undefined;
  closed = false;

  constructor(readonly spec: PtySpec) {}

  write(data: Uint8Array | string): void {
    this.written.push(typeof data === "string" ? encoder.encode(data) : data);
  }

  resize(): void {}

  onData(handler: (data: Uint8Array) => void): void {
    this.data = handler;
  }

  onExit(handler: (code: number) => void): void {
    this.exit = handler;
  }

  close(): void {
    this.closed = true;
  }

  emit(text: string): void {
    this.data?.(encoder.encode(text));
  }

  finish(code: number): void {
    this.exit?.(code);
  }
}

function runtime(): { pty: PtyRuntime; last: () => FakePty | undefined } {
  let current: FakePty | undefined;
  return {
    last: () => current,
    pty: {
      spawn(spec) {
        current = new FakePty(spec);
        return current;
      },
    },
  };
}

describe("task terminals", () => {
  test("streams bytes as they arrive, logs plain lines, and accepts input", async () => {
    const lines: string[] = [];
    const notes: string[] = [];
    const host = runtime();
    let ids = 0;
    const terminals = new TaskTerminals({
      pty: host.pty,
      prepare: async (name) => ({ args: ["bun", name], shell: false, workDir: "/repo", env: { PATH: "/usr/bin" } }),
      logLine: (_service, line) => lines.push(line),
      log: (_service, _level, message) => notes.push(message),
      id: () => `000000000000000${ids += 1}`.slice(-16),
    });
    const opened = await terminals.open("ask", 100, 40, {});
    expect(opened.cols).toBe(100);
    expect(opened.rows).toBe(40);
    expect(notes).toEqual(["terminal bun ask"]);
    const pty = host.last();
    expect(pty?.spec.env.PATH).toBe("/usr/bin");
    pty?.emit("\x1b[32mhello\x1b[0m\n");
    const chunk = terminals.read(opened.id, 0);
    expect(new TextDecoder().decode(decodeBase64(chunk.data))).toBe("\x1b[32mhello\x1b[0m\n");
    expect(lines).toEqual(["hello"]);
    const seen: string[] = [];
    const stop = terminals.subscribe(opened.id, 0, (event) => {
      if (event.type === "data") {
        seen.push(new TextDecoder().decode(event.bytes));
      }
    });
    expect(seen).toEqual(["\x1b[32mhello\x1b[0m\n"]);
    terminals.write(opened.id, encoder.encode("sam\n"));
    expect(new TextDecoder().decode(pty?.written[0] ?? new Uint8Array())).toBe("sam\n");
    pty?.finish(0);
    const done = terminals.read(opened.id, chunk.next);
    expect(done.exited).toBe(true);
    expect(done.code).toBe(0);
    stop();
  });

  test("replacing a task closes the previous terminal", async () => {
    const host = runtime();
    let n = 0;
    const terminals = new TaskTerminals({
      pty: host.pty,
      prepare: async () => ({ args: ["echo"], shell: false, workDir: "", env: {} }),
      logLine: () => undefined,
      log: () => undefined,
      id: () => {
        n += 1;
        return n === 1 ? "aaaaaaaaaaaaaaaa" : "bbbbbbbbbbbbbbbb";
      },
    });
    const first = await terminals.open("ask", 80, 24, {});
    const firstPty = host.last();
    const second = await terminals.open("ask", 80, 24, {});
    expect(firstPty?.closed).toBe(true);
    expect(terminals.has(first.id)).toBe(false);
    expect(second.id).toBe("bbbbbbbbbbbbbbbb");
  });
});
