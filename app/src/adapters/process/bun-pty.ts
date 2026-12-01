import type { PtyHandle, PtyRuntime, PtySpec } from "../../ports/pty.ts";
import { KindProcessStart, newError } from "../../shared/errors.ts";
import { shellCommand } from "./shell-argv.ts";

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
    closeQuietly(() => this.terminal.close());
    closeQuietly(() => this.child.kill());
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
