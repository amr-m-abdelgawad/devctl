import { Terminal } from "@xterm/headless";
import { useKeyboard } from "@opentui/react";
import type { KeyEvent } from "@opentui/core";
import { useEffect, useRef, useState } from "react";
import type { Controller } from "../../../application/client-runtime.ts";
import { decodeBase64, encodeBase64 } from "../../../shared/base64.ts";
import { humanMessage } from "../../../shared/errors.ts";
import { keyToPty } from "../helpers/terminal-keys.ts";
import { paintTerminal } from "../helpers/terminal-paint.ts";
import { OverlayShell } from "../layout.tsx";
import type { Palette } from "../themes.ts";

const POLL_MS = 40;
const MIN_COLS = 20;
const MAX_COLS = 160;
const MIN_ROWS = 6;
const MAX_ROWS = 40;

export function TaskTerminalOverlay(props: {
  palette: Palette;
  task: string;
  controller: Controller | undefined;
  termW: number;
  termH: number;
  onClose: () => void;
}) {
  const { palette, task, controller, termW, termH, onClose } = props;
  const cols = clamp(termW - 6, MIN_COLS, MAX_COLS);
  const rows = clamp(termH - 8, MIN_ROWS, MAX_ROWS);
  const termRef = useRef<Terminal | undefined>(undefined);
  const sessionRef = useRef("");
  const [frame, setFrame] = useState(0);
  const [code, setCode] = useState<number | null>(null);
  const [error, setError] = useState(controller ? "" : "no daemon attached");
  const painted = termRef.current ? paintTerminal(termRef.current, { defaultFg: palette.text, defaultBg: palette.background }) : [];

  useEffect(() => {
    if (!controller) {
      return undefined;
    }
    const term = new Terminal({ cols, rows, allowProposedApi: true });
    termRef.current = term;
    let stop = false;
    let session = "";
    void runSession(controller, term, task, cols, rows, {
      stopped: () => stop,
      onSession: (id) => {
        session = id;
        sessionRef.current = id;
      },
      onExit: setCode,
      onFrame: () => setFrame((value) => value + 1),
      onError: (message) => {
        if (!stop) {
          setError(message);
        }
      },
    });
    return () => {
      stop = true;
      sessionRef.current = "";
      if (session !== "") {
        void controller.closeTaskTerminal(session);
      }
      term.dispose();
      termRef.current = undefined;
    };
  }, [controller, task]);

  useEffect(() => {
    const term = termRef.current;
    const id = sessionRef.current;
    if (!term || id === "" || !controller) {
      return;
    }
    term.resize(cols, rows);
    void controller.resizeTaskTerminal(id, cols, rows);
    setFrame((value) => value + 1);
  }, [cols, rows, controller]);

  useKeyboard((key: KeyEvent) => {
    if (key.ctrl && (key.name ?? "").toLowerCase() === "q") {
      onClose();
      return;
    }
    const id = sessionRef.current;
    const bytes = keyToPty(key);
    if (controller && id !== "" && bytes) {
      void controller.writeTaskTerminal(id, encodeBase64(bytes));
    }
    key.stopPropagation();
  });

  const title = code === null ? `task  ${task}` : `task  ${task}  exited ${code}`;
  return (
    <OverlayShell
      palette={palette}
      title={title}
      bottomTitle="type to the task  ·  ctrl+q terminate"
      termW={termW}
      termH={termH}
      preferW={Math.min(termW, cols + 4)}
      preferH={Math.min(termH, rows + 5)}
    >
      {error !== "" ? (
        <text fg={palette.error}>{error}</text>
      ) : (
        <box flexDirection="column" height={rows} overflow="hidden">
          {painted.map((row, index) => (
            <text key={`${frame}-${index}`} wrapMode="none">
              {row.spans.map((span, spanIndex) => span.bg
                ? <span key={spanIndex} fg={span.fg} bg={span.bg}>{span.text}</span>
                : <span key={spanIndex} fg={span.fg}>{span.text}</span>)}
            </text>
          ))}
        </box>
      )}
    </OverlayShell>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function runSession(
  controller: Controller,
  term: Terminal,
  task: string,
  cols: number,
  rows: number,
  hooks: {
    stopped: () => boolean;
    onSession: (id: string) => void;
    onExit: (code: number | null) => void;
    onFrame: () => void;
    onError: (message: string) => void;
  },
): Promise<void> {
  try {
    const opened = await controller.openTaskTerminal(task, cols, rows);
    if (hooks.stopped()) {
      await controller.closeTaskTerminal(opened.id);
      return;
    }
    hooks.onSession(opened.id);
    let offset = 0;
    while (!hooks.stopped()) {
      const chunk = await controller.readTaskTerminal(opened.id, offset);
      if (chunk.data !== "") {
        await writeTerm(term, decodeBase64(chunk.data));
        offset = chunk.next;
        hooks.onFrame();
      }
      if (chunk.exited) {
        hooks.onExit(chunk.code);
        hooks.onFrame();
        return;
      }
      if (chunk.data === "") {
        await delay(POLL_MS);
      }
    }
  } catch (err) {
    hooks.onError(humanMessage(err));
  }
}

function writeTerm(term: Terminal, bytes: Uint8Array): Promise<void> {
  return new Promise((resolve) => {
    term.write(bytes, () => resolve());
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
