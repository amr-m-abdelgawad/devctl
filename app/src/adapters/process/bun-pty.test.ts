import { describe, expect, test } from "bun:test";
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
    const shell = createBunPtyRuntime().spawn({
      args: ["python3 -u -c 'import os,time; print(os.getpid(), flush=True); time.sleep(60)'"],
      shell: true,
      workDir: "",
      env: { PATH: process.env.PATH ?? "" },
      cols: 80,
      rows: 24,
    });
    const child = await readPid(shell);
    shell.close();
    await Bun.sleep(200);
    expect(alive(shell.pid)).toBe(false);
    expect(alive(child)).toBe(false);

    const stubborn = createBunPtyRuntime().spawn({
      args: ["python3", "-u", "-c", "import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); signal.signal(signal.SIGHUP, signal.SIG_IGN); print('up', flush=True); time.sleep(60)"],
      shell: false,
      workDir: "",
      env: { PATH: process.env.PATH ?? "" },
      cols: 80,
      rows: 24,
    });
    const started = Date.now();
    let sawUp = false;
    const chunks: Uint8Array[] = [];
    stubborn.onData((data) => chunks.push(data));
    while (!sawUp && Date.now() - started < 3_000) {
      await Bun.sleep(20);
      sawUp = new TextDecoder().decode(Buffer.concat(chunks)).includes("up");
    }
    stubborn.close();
    await Bun.sleep(200);
    expect(alive(stubborn.pid)).toBe(false);
  });
});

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

async function readPid(handle: { onData(handler: (data: Uint8Array) => void): void }): Promise<number> {
  const chunks: Uint8Array[] = [];
  handle.onData((data) => chunks.push(data));
  const started = Date.now();
  while (Date.now() - started < 3_000) {
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    const match = /(?:^|[\r\n])(\d+)(?:\r|\n)/.exec(text);
    const pid = Number(match?.[1] ?? "");
    if (pid > 1) {
      return pid;
    }
    await Bun.sleep(20);
  }
  throw new Error("task did not print its pid");
}