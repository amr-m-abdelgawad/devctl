import type { TerminalSessionInfo } from "../src/domain/terminal/types.ts";
import { decodeBase64, encodeBase64 } from "../src/shared/base64.ts";
import { controlAuthHeaders } from "./session.ts";

export type LiveTerminal = TerminalSessionInfo & { runId: number };

let live: LiveTerminal | undefined;
let nextRun = 0;
let stopRequested = false;

// Set when Terminate is clicked before the session id exists. The open that
// is still in flight has to kill that process, because the button cannot.
export function requestTaskStop(): void {
  stopRequested = true;
}

export function takeTaskStop(): boolean {
  const stop = stopRequested;
  stopRequested = false;
  return stop;
}

export function currentTaskTerminal(): LiveTerminal | undefined {
  return live;
}

export function allocateTaskRun(): number {
  nextRun += 1;
  return nextRun;
}

export function rememberTaskTerminal(next: LiveTerminal): void {
  live = next;
}

export function forgetTaskTerminal(): void {
  live = undefined;
}

export function takeNdjsonLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.filter((line) => line.length > 0), rest };
}

export type TerminalStreamEvent =
  | { kind: "data"; bytes: Uint8Array }
  | { kind: "exit"; code: number }
  | { kind: "ignore" };

export function parseTerminalLine(line: string): TerminalStreamEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line) as unknown;
  } catch {
    return { kind: "ignore" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { kind: "ignore" };
  }
  const record = parsed as { b64?: unknown; exit?: unknown };
  if (typeof record.exit === "number") {
    return { kind: "exit", code: record.exit };
  }
  if (typeof record.b64 === "string" && record.b64 !== "") {
    return { kind: "data", bytes: decodeBase64(record.b64) };
  }
  return { kind: "ignore" };
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...controlAuthHeaders() },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: { error?: string } = {};
  if (text !== "") {
    try {
      parsed = JSON.parse(text) as { error?: string };
    } catch {
      throw new Error(text || `${res.status} ${path}`);
    }
  }
  if (!res.ok) {
    throw new Error(parsed.error || `${res.status} ${path}`);
  }
  return parsed as T;
}

export function openTaskTerminal(name: string, cols: number, rows: number): Promise<TerminalSessionInfo> {
  return postJson("/api/terminals", { name, cols, rows });
}

export function writeTaskTerminal(id: string, data: string): Promise<unknown> {
  return postJson(`/api/terminals/${id}/input`, { data: encodeBase64(new TextEncoder().encode(data)) });
}

export function resizeTaskTerminal(id: string, cols: number, rows: number): Promise<unknown> {
  return postJson(`/api/terminals/${id}/resize`, { cols, rows });
}

export function closeTaskTerminal(id: string): Promise<unknown> {
  return postJson(`/api/terminals/${id}/close`, {});
}

export async function readTerminalStream(
  id: string,
  signal: AbortSignal,
  onData: (bytes: Uint8Array) => void,
  onExit: (code: number) => void,
): Promise<void> {
  const res = await fetch(`/api/terminals/${id}/stream?offset=0`, { headers: controlAuthHeaders(), signal });
  if (!res.ok || !res.body) {
    const failed = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(failed.error || `${res.status} terminal stream`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const step = await reader.read();
    if (step.done) {
      return;
    }
    buffer += decoder.decode(step.value, { stream: true });
    const taken = takeNdjsonLines(buffer);
    buffer = taken.rest;
    for (const line of taken.lines) {
      const event = parseTerminalLine(line);
      if (event.kind === "data") {
        onData(event.bytes);
      } else if (event.kind === "exit") {
        onExit(event.code);
      }
    }
  }
}
