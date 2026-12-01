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
    writeFileSync(join(dir, "sleeper.js"), "console.log(process.pid);\nsetInterval(() => {}, 1000);\n");
    writeFileSync(join(dir, "stubborn.js"), STUBBORN_SCRIPT);
    // A relative script and this directory as the working directory. Quoting an
    // absolute path makes cmd.exe drop the command, and the default 5s test
    // limit then hides the reason.
    const shell = createBunPtyRuntime().spawn({
      args: ["bun sleeper.js"],
      shell: true,
      workDir: dir,
      env: taskEnv(),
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
        args: [process.execPath, join(dir, "stubborn.js")],
        shell: false,
        workDir: dir,
        env: taskEnv(),
        cols: 80,
        rows: 24,
      });
      await waitFor(stubborn, "up");
      stubborn.close();
      await untilDead(stubborn.pid);
    } finally {
      shell.close();
      stubborn?.close();
      await removeDir(dir);
    }
  }, 20_000);
});

const STUBBORN_SCRIPT = `for (const name of ["SIGTERM", "SIGHUP"]) {
  try { process.on(name, () => {}); } catch { /* Windows has no such signal. */ }
}
console.log("up");
setInterval(() => {}, 1000);
`;

const REMOVE_WAIT_MS = 1_000;

async function removeDir(dir: string): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < REMOVE_WAIT_MS) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = fsCode(err);
      if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") {
        throw err;
      }
      await Bun.sleep(50);
    }
  }
  // Windows can keep the directory locked after the process is gone because
  // it was the task's working directory. The assertions above already require
  // the process to be dead.
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    const code = fsCode(err);
    if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") {
      throw err;
    }
  }
}

function fsCode(err: unknown): string {
  if (typeof err === "object" && err !== null && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return "";
}

function taskEnv(): Record<string, string> {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
  for (const key of ["PATHEXT", "SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP"]) {
    const value = process.env[key];
    if (value) {
      env[key] = value;
    }
  }
  return env;
}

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

const WAIT_MS = 8_000;

async function untilDead(pid: number): Promise<void> {
  const started = Date.now();
  while (alive(pid) && Date.now() - started < WAIT_MS) {
    await Bun.sleep(50);
  }
  expect(alive(pid)).toBe(false);
}

async function waitFor(handle: { onData(handler: (data: Uint8Array) => void): void }, needle: string): Promise<void> {
  const chunks: Uint8Array[] = [];
  handle.onData((data) => chunks.push(data));
  const started = Date.now();
  while (Date.now() - started < WAIT_MS) {
    if (new TextDecoder().decode(Buffer.concat(chunks)).includes(needle)) {
      return;
    }
    await Bun.sleep(20);
  }
  throw new Error(`task did not print ${needle}: ${JSON.stringify(new TextDecoder().decode(Buffer.concat(chunks)))}`);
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
  throw new Error(`task did not print its pid: ${JSON.stringify(new TextDecoder().decode(Buffer.concat(chunks)))}`);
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