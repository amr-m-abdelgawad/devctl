import type { KeyLike } from "../keymap.ts";

const encoder = new TextEncoder();

const NAMED: Record<string, string> = {
  return: "\r",
  enter: "\r",
  backspace: "\x7f",
  escape: "\x1b",
  tab: "\t",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  delete: "\x1b[3~",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
};

const CTRL_A = 97;
const CTRL_Z = 122;
const CTRL_BASE = 96;

// ctrl+q closes the task terminal, so it is not forwarded to the process.
export function keyToPty(key: KeyLike): Uint8Array | undefined {
  const name = (key.name ?? "").toLowerCase();
  if (key.ctrl && name === "q") {
    return undefined;
  }
  if (key.ctrl && name.length === 1) {
    const code = name.charCodeAt(0);
    if (code >= CTRL_A && code <= CTRL_Z) {
      return Uint8Array.of(code - CTRL_BASE);
    }
  }
  if (name === "tab" && key.shift) {
    return encoder.encode("\x1b[Z");
  }
  const named = NAMED[name];
  if (named) {
    return encoder.encode(named);
  }
  if (key.sequence && key.sequence.length > 0 && !key.ctrl && !key.meta) {
    return encoder.encode(key.sequence);
  }
  return undefined;
}
