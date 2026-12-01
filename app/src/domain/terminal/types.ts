export type TerminalSessionInfo = {
  id: string;
  task: string;
  pid: number;
  cols: number;
  rows: number;
};

// `data` is base64. Empty when this poll has no new bytes.
export type TerminalChunk = {
  offset: number;
  next: number;
  data: string;
  exited: boolean;
  code: number | null;
  trimmed: boolean;
};

export type TerminalPush =
  | { type: "data"; bytes: Uint8Array }
  | { type: "exit"; code: number };

export type TaskTerminalControl = {
  open(name: string, cols: number, rows: number): Promise<TerminalSessionInfo>;
  read(id: string, offset: number): TerminalChunk;
  write(id: string, data: Uint8Array): void;
  resize(id: string, cols: number, rows: number): void;
  close(id: string): void;
  has(id: string): boolean;
  subscribe(id: string, offset: number, listener: (event: TerminalPush) => void): () => void;
};
