import type { IBufferCell, Terminal } from "@xterm/headless";

export type PaintedSpan = { text: string; fg: string; bg: string };
export type PaintedRow = { spans: PaintedSpan[] };
export type PaintOptions = { defaultFg: string; defaultBg: string };

// The same 16 ANSI colors xterm.js uses, so the TUI matches the web terminal.
const ANSI16 = [
  "#2e3436", "#cc0000", "#4e9a06", "#c4a000", "#3465a4", "#75507b", "#06989a", "#d3d7cf",
  "#555753", "#ef2929", "#8ae234", "#fce94f", "#729fcf", "#ad7fa8", "#34e2e2", "#eeeeec",
] as const;
const CUBE = [0x00, 0x5f, 0x87, 0xaf, 0xd7, 0xff] as const;
const ANSI16_COUNT = 16;
const BRIGHT_OFFSET = 8;
const CUBE_END = 232;
const GRAY_BASE = 8;
const GRAY_STEP = 10;

export function paintTerminal(term: Terminal, options: PaintOptions): PaintedRow[] {
  const buffer = term.buffer.active;
  const rows: PaintedRow[] = [];
  for (let row = 0; row < term.rows; row += 1) {
    const cursorX = row === buffer.cursorY ? buffer.cursorX : -1;
    rows.push(paintRow(buffer.getLine(buffer.viewportY + row), term.cols, cursorX, options));
  }
  return rows;
}

function paintRow(line: { getCell(x: number): IBufferCell | undefined } | undefined, cols: number, cursorX: number, options: PaintOptions): PaintedRow {
  const spans: PaintedSpan[] = [];
  if (!line) {
    pushSpan(spans, " ".repeat(cols), options.defaultFg, "");
    return { spans };
  }
  for (let x = 0; x < cols; x += 1) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) {
      continue;
    }
    const colors = cellColors(cell, options, x === cursorX);
    const chars = cell.getChars();
    pushSpan(spans, chars === "" ? " " : chars, colors.fg, colors.bg);
  }
  if (spans.length === 0) {
    pushSpan(spans, " ", options.defaultFg, "");
  }
  return { spans };
}

function cellColors(cell: IBufferCell, options: PaintOptions, cursor: boolean): { fg: string; bg: string } {
  const bold = cell.isBold() !== 0;
  let fg = cell.isFgDefault() ? options.defaultFg : colorValue(cell.isFgRGB(), cell.getFgColor(), options.defaultFg, bold);
  let bg = cell.isBgDefault() ? "" : colorValue(cell.isBgRGB(), cell.getBgColor(), "", false);
  if (cell.isInverse() !== 0 || cursor) {
    const nextFg = bg === "" ? options.defaultBg : bg;
    bg = fg;
    fg = nextFg;
  }
  return { fg, bg };
}

function colorValue(rgb: boolean, value: number, fallback: string, bold: boolean): string {
  if (rgb) {
    return hex((value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff);
  }
  // xterm draws a bold base ANSI color as the matching bright color. The web
  // terminal does the same, so bold cyan stays bright here too.
  const index = bold && value >= 0 && value < BRIGHT_OFFSET ? value + BRIGHT_OFFSET : value;
  return paletteColor(index) || fallback;
}

function paletteColor(index: number): string {
  if (index >= 0 && index < ANSI16_COUNT) {
    return ANSI16[index] ?? "";
  }
  if (index < CUBE_END) {
    const offset = index - ANSI16_COUNT;
    const red = CUBE[Math.floor(offset / 36)] ?? 0;
    const green = CUBE[Math.floor((offset % 36) / 6)] ?? 0;
    const blue = CUBE[offset % 6] ?? 0;
    return hex(red, green, blue);
  }
  const gray = GRAY_BASE + (index - CUBE_END) * GRAY_STEP;
  return hex(gray, gray, gray);
}

function hex(red: number, green: number, blue: number): string {
  return `#${channel(red)}${channel(green)}${channel(blue)}`;
}

function channel(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function pushSpan(spans: PaintedSpan[], text: string, fg: string, bg: string): void {
  const last = spans[spans.length - 1];
  if (last && last.fg === fg && last.bg === bg) {
    last.text += text;
    return;
  }
  spans.push({ text, fg, bg });
}
