import { readdirSync, readFileSync } from "node:fs";
import type { PtyHandle, PtyRuntime, PtySpec } from "../../ports/pty.ts";
import { KindProcessStart, newError } from "../../shared/errors.ts";
import { shellCommand } from "./shell-argv.ts";
import { killProcessTreeWindows } from "./windows.ts";

const DEFAULT_TERM = "xterm-256color";
const DEFAULT_COLORTERM = "truecolor";

type BunTerminal = {
  write(data: string | Uint8Array): void;
  resize(cols: number, rows: number): void;
  close(): void;
};

type BunTerminalCtor = new (options: {
  cols: number;
  rows: number;
  data: (terminal: BunTerminal, data: Uint8Array | string) => void;
}) => BunTerminal;

type BunChild = {
  pid: number;
  exited: Promise<number | null | undefined>;
  kill(): void;
};

function terminalCtor(): BunTerminalCtor {
  const ctor = (Bun as unknown as { Terminal?: BunTerminalCtor }).Terminal;
  if (!ctor) {
    throw newError(KindProcessStart, "this Bun build has no terminal");
  }
  return ctor;
}

function asBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

// Bytes can arrive before the caller registers onData. Hold them so the first
// prompt is not lost between spawn and the subscription.
class BunPty implements PtyHandle {
  readonly pid: number;
  private readonly terminal: BunTerminal;
  private readonly child: BunChild;
  private readonly pending: Uint8Array[] = [];
  private dataHandler: ((data: Uint8Array) => void) | undefined;
  private exitHandler: ((code: number) => void) | undefined;
  private exitCode: number | undefined;
  private closed = false;

  constructor(spec: PtySpec) {
    const Ctor = terminalCtor();
    this.terminal = new Ctor({
      cols: spec.cols,
      rows: spec.rows,
      data: (_terminal, data) => {
        this.push(asBytes(data));
      },
    });
    const env = { ...spec.env };
    if (!env.TERM) {
      env.TERM = DEFAULT_TERM;
    }
    if (!env.COLORTERM) {
      env.COLORTERM = DEFAULT_COLORTERM;
    }
    const cmd = spec.shell ? shellCommand(spec.args) : spec.args;
    const spawn = Bun.spawn as unknown as (argv: string[], options: {
      cwd?: string;
      env: Record<string, string>;
      terminal: BunTerminal;
    }) => BunChild;
    this.child = spawn(cmd, {
      cwd: spec.workDir === "" ? undefined : spec.workDir,
      env,
      terminal: this.terminal,
    });
    this.pid = this.child.pid;
    void this.child.exited.then((code) => {
      this.finish(typeof code === "number" ? code : 0);
    });
  }

  write(data: Uint8Array | string): void {
    if (this.closed) {
      return;
    }
    this.terminal.write(data);
  }

  resize(cols: number, rows: number): void {
    if (this.closed) {
      return;
    }
    this.terminal.resize(cols, rows);
  }

  onData(handler: (data: Uint8Array) => void): void {
    this.dataHandler = handler;
    const queued = this.pending.splice(0);
    for (const chunk of queued) {
      handler(chunk);
    }
  }

  onExit(handler: (code: number) => void): void {
    this.exitHandler = handler;
    if (this.exitCode !== undefined) {
      handler(this.exitCode);
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    // SIGTERM stops at the shell and is ignored by a task that handles it.
    // Terminate kills the terminal's process group, so the task and anything
    // it started both exit.
    terminateTree(this.pid);
    closeQuietly(() => this.child.kill());
    closeQuietly(() => this.terminal.close());
  }

  private push(data: Uint8Array): void {
    if (data.byteLength === 0) {
      return;
    }
    if (this.dataHandler) {
      this.dataHandler(data);
      return;
    }
    this.pending.push(data);
  }

  private finish(code: number): void {
    if (this.exitCode !== undefined) {
      return;
    }
    this.exitCode = code;
    this.exitHandler?.(code);
  }
}

function terminateTree(pid: number): void {
  if (!(pid > 0)) {
    return;
  }
  if (process.platform === "win32") {
    void killProcessTreeWindows(pid, "SIGKILL");
    return;
  }
  // The PTY session shares the daemon's process group, so a group kill would
  // stop the supervisor. Kill the task and every process it started.
  for (const target of descendantPids(pid)) {
    signal(target, "SIGKILL");
  }
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch (err) {
    if (!(err instanceof Error)) {
      throw err;
    }
  }
}

function descendantPids(root: number): number[] {
  const children = childMap();
  const out: number[] = [];
  const walk = (pid: number): void => {
    for (const child of children.get(pid) ?? []) {
      walk(child);
      out.push(child);
    }
  };
  walk(root);
  out.push(root);
  return out;
}

function childMap(): Map<number, number[]> {
  if (process.platform === "linux") {
    return linuxChildMap();
  }
  return psChildMap();
}

function linuxChildMap(): Map<number, number[]> {
  const children = new Map<number, number[]>();
  let names: string[] = [];
  try {
    names = readdirSync("/proc");
  } catch (err) {
    if (!(err instanceof Error)) {
      throw err;
    }
    return children;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) {
      continue;
    }
    const pid = Number(name);
    const parent = parentPid(pid);
    if (parent <= 0) {
      continue;
    }
    const list = children.get(parent) ?? [];
    list.push(pid);
    children.set(parent, list);
  }
  return children;
}

function parentPid(pid: number): number {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    const parent = Number(stat.slice(close + 1).trim().split(/\s+/)[1]);
    return Number.isInteger(parent) ? parent : 0;
  } catch (err) {
    if (!(err instanceof Error)) {
      throw err;
    }
    return 0;
  }
}

function psChildMap(): Map<number, number[]> {
  const children = new Map<number, number[]>();
  const result = Bun.spawnSync(["ps", "-ax", "-o", "pid=,ppid="], { stdout: "pipe", stderr: "ignore" });
  const text = new TextDecoder().decode(result.stdout);
  for (const line of text.split("\n")) {
    const [pidText, parentText] = line.trim().split(/\s+/);
    const pid = Number(pidText);
    const parent = Number(parentText);
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(parent) || parent <= 0) {
      continue;
    }
    const list = children.get(parent) ?? [];
    list.push(pid);
    children.set(parent, list);
  }
  return children;
}

function closeQuietly(close: () => void): void {
  try {
    close();
  } catch (err) {
    // The process or the PTY may already be gone when the session ends.
    if (!(err instanceof Error)) {
      throw err;
    }
  }
}

export function createBunPtyRuntime(): PtyRuntime {
  return {
    spawn(spec: PtySpec): PtyHandle {
      return new BunPty(spec);
    },
  };
}
