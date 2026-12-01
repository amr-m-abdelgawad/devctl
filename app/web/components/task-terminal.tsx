import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx";
import {
  closeTaskTerminal,
  currentTaskTerminal,
  forgetTaskTerminal,
  requestTaskStop,
  takeTaskStop,
  isAbortError,
  openTaskTerminal,
  readTerminalStream,
  rememberTaskTerminal,
  resizeTaskTerminal,
  writeTaskTerminal,
} from "../terminal.ts";

const FALLBACK_COLS = 80;
const FALLBACK_ROWS = 24;
const FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

export function TaskTerminalPanel(props: { task: string; runId: number; onDismiss: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [pid, setPid] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return undefined;
    }
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: FONT,
      fontSize: 13,
      scrollback: 5_000,
      theme: { background: "#000000", foreground: "#e5e5e5", cursor: "#e5e5e5" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    term.focus();
    let session = "";
    let disposed = false;
    const queued: string[] = [];
    const send = (data: string): void => {
      if (session === "") {
        queued.push(data);
        return;
      }
      void writeTaskTerminal(session, data);
    };
    const subscription = term.onData(send);
    const abort = new AbortController();
    const sized = { cols: term.cols, rows: term.rows };
    const publishSize = (): void => {
      fit.fit();
      if (session === "" || (term.cols === sized.cols && term.rows === sized.rows)) {
        return;
      }
      sized.cols = term.cols;
      sized.rows = term.rows;
      void resizeTaskTerminal(session, term.cols, term.rows);
    };
    const observer = new ResizeObserver(publishSize);
    observer.observe(host);
    void attach(term, props.task, props.runId, abort.signal, {
      isDisposed: () => disposed,
      setSession: (id) => {
        session = id;
      },
      flush: () => {
        const pending = queued.splice(0);
        for (const data of pending) {
          void writeTaskTerminal(session, data);
        }
      },
      onPid: setPid,
      onExit: setExitCode,
      onData: (bytes) => term.write(bytes),
    }).catch((err: unknown) => {
      if (!disposed && !isAbortError(err)) {
        setError(err instanceof Error ? err.message : "Terminal failed");
      }
    });
    return () => {
      disposed = true;
      abort.abort();
      observer.disconnect();
      subscription.dispose();
      term.dispose();
    };
  }, [props.runId, props.task]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Terminal · {props.task}</CardTitle>
        {exitCode === null ? <Badge variant="warning">Running{pid ? ` · pid ${pid}` : ""}</Badge> : <Badge variant={exitCode === 0 ? "success" : "destructive"}>Exit {exitCode}</Badge>}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          Output shows as the task prints it, in normal terminal colors. Type here to answer a prompt. Terminate stops it immediately, including while it waits for input.
        </p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div ref={hostRef} className="task-terminal-host" role="region" aria-label={`${props.task} terminal`} />
        <div>
          <Button size="sm" variant={exitCode === null ? "destructive" : "outline"} onClick={() => void dismiss(props.onDismiss)}>
            {exitCode === null ? "Terminate" : "Dismiss"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

async function closeQuietly(id: string): Promise<void> {
  try {
    await closeTaskTerminal(id);
  } catch (err) {
    if (!(err instanceof Error)) {
      throw err;
    }
  }
}

async function dismiss(onDismiss: () => void): Promise<void> {
  const current = currentTaskTerminal();
  if (current) {
    forgetTaskTerminal();
    await closeQuietly(current.id);
  } else {
    requestTaskStop();
  }
  onDismiss();
}

async function attach(
  term: Terminal,
  task: string,
  runId: number,
  signal: AbortSignal,
  hooks: {
    isDisposed: () => boolean;
    setSession: (id: string) => void;
    flush: () => void;
    onPid: (pid: number) => void;
    onExit: (code: number) => void;
    onData: (bytes: Uint8Array) => void;
  },
): Promise<void> {
  const existing = currentTaskTerminal();
  const reuse = existing !== undefined && existing.task === task && existing.runId === runId && existing.id !== "";
  if (!reuse && existing) {
    forgetTaskTerminal();
    await closeQuietly(existing.id);
  }
  const opened = reuse && existing
    ? existing
    : await openTaskTerminal(task, term.cols >= 2 ? term.cols : FALLBACK_COLS, term.rows >= 2 ? term.rows : FALLBACK_ROWS);
  if (!reuse) {
    rememberTaskTerminal({ ...opened, runId });
  }
  if (takeTaskStop()) {
    if (!reuse) {
      forgetTaskTerminal();
      await closeQuietly(opened.id);
    }
    return;
  }
  if (hooks.isDisposed()) {
    return;
  }
  hooks.setSession(opened.id);
  hooks.onPid(opened.pid);
  hooks.flush();
  await readTerminalStream(opened.id, signal, hooks.onData, hooks.onExit);
}
