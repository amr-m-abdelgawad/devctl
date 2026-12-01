import type { IncomingMessage, ServerResponse } from "node:http";
import type { TaskTerminalControl } from "../../domain/terminal/types.ts";
import { encodeBase64 } from "../../shared/base64.ts";

const JSONL = "application/x-ndjson; charset=utf-8";
const NOSNIFF = { "X-Content-Type-Options": "nosniff" } as const;

const TERMINAL_ID = /^[a-f0-9]{16}$/;

export function terminalId(value: string): string | undefined {
  return TERMINAL_ID.test(value) ? value : undefined;
}

// One JSON object per line. `b64` is raw PTY bytes. `exit` is the process status.
export function pipeTerminal(control: TaskTerminalControl, id: string, offset: number, req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": JSONL,
    "Cache-Control": "no-store",
    ...NOSNIFF,
  });
  let closed = false;
  // Replay runs inside subscribe, before this assignment, so the first exit
  // must not read the stopper before it exists.
  let unsubscribe = (): void => undefined;
  const writeLine = (body: unknown): void => {
    if (closed) {
      return;
    }
    res.write(`${JSON.stringify(body)}\n`);
  };
  const finish = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    unsubscribe();
    res.end();
  };
  unsubscribe = control.subscribe(id, offset, (event) => {
    if (event.type === "data") {
      writeLine({ b64: encodeBase64(event.bytes) });
      return;
    }
    writeLine({ exit: event.code });
    finish();
  });
  req.on("close", finish);
  res.on("error", finish);
}

export function terminalOffset(value: string | null): number {
  if (value === null || value === "") {
    return 0;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return 0;
  }
  return Math.trunc(parsed);
}
