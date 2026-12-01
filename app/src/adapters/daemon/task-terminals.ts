import { randomBytes } from "node:crypto";
import { LineSplitter } from "../storage/ingest/line-splitter.ts";
import type { PtyHandle, PtyRuntime } from "../../ports/pty.ts";
import { appendBytes, createByteLog, readBytes, type ByteLog } from "../../domain/terminal/replay.ts";
import type { TerminalChunk, TerminalPush, TerminalSessionInfo } from "../../domain/terminal/types.ts";
import { stripAnsi } from "../../domain/logs/ansi.ts";
import { KindGeneral, newError } from "../../shared/errors.ts";
import { encodeBase64 } from "../../shared/base64.ts";

const REPLAY_CAP = 256 * 1024;
const READ_MAX = 64 * 1024;
const WRITE_MAX = 32 * 1024;
const MAX_SESSIONS = 4;
const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const MIN_COLS = 20;
const MAX_COLS = 240;
const MIN_ROWS = 5;
const MAX_ROWS = 80;
const ID_BYTES = 8;

export type PreparedTask = {
  args: string[];
  shell: boolean;
  workDir: string;
  env: Record<string, string>;
};

export type TaskTerminalDeps = {
  pty: PtyRuntime;
  prepare(name: string, clientEnv: Record<string, string>): Promise<PreparedTask>;
  logLine(service: string, line: string, pid: number): void;
  log(service: string, level: string, message: string): void;
  id?: () => string;
};

type Listener = (event: TerminalPush) => void;

type Session = {
  info: TerminalSessionInfo;
  log: ByteLog;
  handle: PtyHandle;
  splitter: LineSplitter;
  listeners: Set<Listener>;
  exited: boolean;
  code: number | null;
};

export class TaskTerminals {
  private readonly sessions = new Map<string, Session>();
  private readonly order: string[] = [];

  constructor(private readonly deps: TaskTerminalDeps) {}

  async open(name: string, cols: number, rows: number, clientEnv: Record<string, string>): Promise<TerminalSessionInfo> {
    const prepared = await this.deps.prepare(name, clientEnv);
    if (prepared.args.length === 0) {
      throw newError(KindGeneral, `task ${name} has no command`);
    }
    this.closeNamed(name);
    this.evictOldest();
    const size = clampSize(cols, rows);
    const info: TerminalSessionInfo = {
      id: this.deps.id?.() ?? randomBytes(ID_BYTES).toString("hex"),
      task: name,
      pid: 0,
      cols: size.cols,
      rows: size.rows,
    };
    const handle = this.deps.pty.spawn({
      args: prepared.args,
      shell: prepared.shell,
      workDir: prepared.workDir,
      env: prepared.env,
      cols: size.cols,
      rows: size.rows,
    });
    info.pid = handle.pid;
    const session: Session = {
      info,
      log: createByteLog(),
      handle,
      splitter: new LineSplitter(),
      listeners: new Set(),
      exited: false,
      code: null,
    };
    this.sessions.set(info.id, session);
    this.order.push(info.id);
    handle.onData((bytes) => this.onData(session, bytes));
    handle.onExit((code) => this.onExit(session, code));
    this.deps.log(`task:${name}`, "INFO", `terminal ${prepared.args.join(" ")}`);
    return info;
  }

  read(id: string, offset: number): TerminalChunk {
    const session = this.must(id);
    const slice = readBytes(session.log, offset, READ_MAX);
    return {
      offset,
      next: slice.next,
      data: encodeBase64(slice.data),
      exited: session.exited,
      code: session.code,
      trimmed: slice.trimmed,
    };
  }

  write(id: string, data: Uint8Array): void {
    const session = this.must(id);
    if (session.exited || data.byteLength === 0) {
      return;
    }
    if (data.byteLength > WRITE_MAX) {
      throw newError(KindGeneral, "terminal input is too large");
    }
    session.handle.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const session = this.must(id);
    if (session.exited) {
      return;
    }
    const size = clampSize(cols, rows);
    session.info = { ...session.info, cols: size.cols, rows: size.rows };
    session.handle.resize(size.cols, size.rows);
  }

  close(id: string): void {
    const session = this.sessions.get(id);
    if (!session) {
      return;
    }
    this.sessions.delete(id);
    const index = this.order.indexOf(id);
    if (index >= 0) {
      this.order.splice(index, 1);
    }
    session.handle.close();
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.close(id);
    }
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  // Replay runs before the listener is registered. The listener must not write
  // back into the session: a PTY echo during that call would not be replayed.
  subscribe(id: string, offset: number, listener: Listener): () => void {
    const session = this.must(id);
    const pending = readBytes(session.log, offset, REPLAY_CAP);
    if (pending.data.byteLength > 0) {
      listener({ type: "data", bytes: pending.data });
    }
    if (session.exited) {
      listener({ type: "exit", code: session.code ?? 0 });
      return () => undefined;
    }
    session.listeners.add(listener);
    return () => {
      session.listeners.delete(listener);
    };
  }

  private onData(session: Session, bytes: Uint8Array): void {
    appendBytes(session.log, bytes, REPLAY_CAP);
    this.noteLines(session, session.splitter.push(bytes));
    this.emit(session, { type: "data", bytes });
  }

  private onExit(session: Session, code: number): void {
    if (session.exited) {
      return;
    }
    session.exited = true;
    session.code = code;
    this.noteLines(session, session.splitter.finish());
    this.emit(session, { type: "exit", code });
  }

  private emit(session: Session, event: TerminalPush): void {
    for (const listener of [...session.listeners]) {
      try {
        listener(event);
      } catch (err) {
        // One subscriber (a closed HTTP stream) must not drop the others.
        if (!(err instanceof Error)) {
          throw err;
        }
      }
    }
  }

  private noteLines(session: Session, lines: string[]): void {
    for (const line of lines) {
      const plain = stripAnsi(line);
      if (plain === "") {
        continue;
      }
      this.deps.logLine(`task:${session.info.task}`, plain, session.info.pid);
    }
  }

  private closeNamed(name: string): void {
    const ids = [...this.sessions.values()].filter((session) => session.info.task === name).map((session) => session.info.id);
    for (const id of ids) {
      this.close(id);
    }
  }

  private evictOldest(): void {
    while (this.order.length >= MAX_SESSIONS) {
      const oldest = this.order[0];
      if (!oldest) {
        break;
      }
      this.close(oldest);
    }
  }

  private must(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) {
      throw newError(KindGeneral, `unknown terminal ${id}`);
    }
    return session;
  }
}

function clampSize(cols: number, rows: number): { cols: number; rows: number } {
  return {
    cols: clamp(cols, MIN_COLS, MAX_COLS, DEFAULT_COLS),
    rows: clamp(rows, MIN_ROWS, MAX_ROWS, DEFAULT_ROWS),
  };
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
