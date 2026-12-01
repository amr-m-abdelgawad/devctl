import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PtyHandle } from "../../ports/pty.ts";
import { createBunPtyRuntime } from "./bun-pty.ts";

describe("bun pty", () => {
  test("a task sees a real terminal, color, and typed input", async () => {
    const script = [
      'process.stdout.write("tty:" + String(process.stdout.isTTY) + "\\n");',
      'process.stdout.write("\\u001b[32mgreen\\u001b[0m\\n");',
      'process.stdin.once("data", (chunk) => {',
      '  process.stdout.write("got:" + chunk.toString());',
      "  process.exit(0);",
      "});",
    ].join("");
    const chunks: Uint8Array[] = [];
    let code = -1;
    const handle = createBunPtyRuntime().spawn({
      args: [process.execPath, "-e", script],
      shell: false,
      workDir: "",
      env: { PATH: process.env.PATH ?? "" },
      cols: 80,
      rows: 24,
    });
    handle.onData((data) => chunks.push(data));
    handle.onExit((status) => {
      code = status;
    });
    const started = Date.now();
    let output = "";
    while (!output.includes("green") && Date.now() - started < 3_000) {
      await Bun.sleep(20);
      output = new TextDecoder().decode(Buffer.concat(chunks));
    }
    // Enter is a carriage return. A Unix PTY turns that into a newline for the
    // program. Windows ConPTY only hands the line over when it sees CR.
    handle.write("sam\r");
    const deadline = Date.now() + 3_000;
    while (code < 0 && Date.now() < deadline) {
      await Bun.sleep(20);
      output = new TextDecoder().decode(Buffer.concat(chunks));
    }
    handle.close();
    expect(output).toContain("tty:true");
    // ConPTY rewrites the reset sequence `\x1b[0m` to `\x1b[m`. The green SGR is what must survive.
    expect(output).toContain("\u001b[32mgreen");
    expect(output).toContain("got:sam");
    expect(code).toBe(0);
  });

  test("close terminates a shell task and a process that ignores SIGTERM", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devctl-pty-"));
    const sleeper = join(dir, "sleeper.py");
    const stubbornPath = join(dir, "stubborn.py");
    writeFileSync(sleeper, "import os, time\nprint(os.getpid(), flush=True)\ntime.sleep(60)\n");
    writeFileSync(stubbornPath, STUBBORN_SCRIPT);
    const shell = createBunPtyRuntime().spawn({
      args: [`python3 -u "${sleeper}"`],
      shell: true,
      workDir: "",
      env: { PATH: process.env.PATH ?? "" },
      cols: 80,
      rows: 24,
    });
    let stubborn: PtyHandle | undefined;
    try {
      const child = await readPid(shell);
      shell.close();
      await untilDead(shell.pid);
      await untilDead(child);

      stubborn = createBunPtyRuntime().spawn({
        args: ["python3", "-u", stubbornPath],
        shell: false,
        workDir: "",
        env: { PATH: process.env.PATH ?? "" },
        cols: 80,
        rows: 24,
      });
      expect(await waitFor(stubborn, "up")).toBe(true);
      stubborn.close();
      await untilDead(stubborn.pid);
    } finally {
      shell.close();
      stubborn?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const STUBBORN_SCRIPT = `import signal, time
for name in ("SIGTERM", "SIGHUP"):
    sig = getattr(signal, name, None)
    if sig is None:
        continue
    try:
        signal.signal(sig, signal.SIG_IGN)
    except OSError:
        pass
print("up", flush=True)
time.sleep(60)
`;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (!(err instanceof Error)) {
      throw err;
    }
    return false;
  }
}

const WAIT_MS = 3_000;

async function untilDead(pid: number): Promise<void> {
  const started = Date.now();
  while (alive(pid) && Date.now() - started < WAIT_MS) {
    await Bun.sleep(50);
  }
  expect(alive(pid)).toBe(false);
}

async function waitFor(handle: { onData(handler: (data: Uint8Array) => void): void }, needle: string): Promise<boolean> {
  const chunks: Uint8Array[] = [];
  handle.onData((data) => chunks.push(data));
  const started = Date.now();
  while (Date.now() - started < WAIT_MS) {
    if (new TextDecoder().decode(Buffer.concat(chunks)).includes(needle)) {
      return true;
    }
    await Bun.sleep(20);
  }
  return false;
}

async function readPid(handle: { onData(handler: (data: Uint8Array) => void): void }): Promise<number> {
  const chunks: Uint8Array[] = [];
  handle.onData((data) => chunks.push(data));
  const started = Date.now();
  while (Date.now() - started < WAIT_MS) {
    const pid = printedPid(new TextDecoder().decode(Buffer.concat(chunks)));
    if (pid > 1) {
      return pid;
    }
    await Bun.sleep(20);
  }
  throw new Error("task did not print its pid");
}

function printedPid(text: string): number {
  const plain = text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
  for (const line of plain.split(/[\r\n]+/)) {
    const trimmed = line.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }
  }
  return 0;
}