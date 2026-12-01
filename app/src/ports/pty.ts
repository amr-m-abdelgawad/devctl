export type PtySpec = {
  args: string[];
  shell: boolean;
  workDir: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
};

export type PtyHandle = {
  readonly pid: number;
  write(data: Uint8Array | string): void;
  resize(cols: number, rows: number): void;
  onData(handler: (data: Uint8Array) => void): void;
  onExit(handler: (code: number) => void): void;
  close(): void;
};

export type PtyRuntime = {
  spawn(spec: PtySpec): PtyHandle;
};
