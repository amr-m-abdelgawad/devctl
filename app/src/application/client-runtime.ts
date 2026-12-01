import type { InstanceSlot } from "../domain/net/port-slots.ts";
import type { TuiConfig, TuiKeybinds, TuiPreferencePatch, SaveTuiPreferencesOpts, LocalWebPatch } from "../domain/ui/preferences.ts";
import type { DevctlConfig } from "../domain/config/types.ts";
import type { ConfigDiffEntry } from "../domain/config/provenance.ts";
import type { GoogleStatus } from "../domain/identity/google-status.ts";
import type { PersistedState } from "../domain/session/session.ts";
import type { WedgeRecord } from "../domain/daemon/liveness.ts";
import type { Plan } from "../domain/service/services.ts";
import type { LogEvent, LogFilter, LogPageRequest, LogPage, LogFacets } from "../domain/logs/logs.ts";
import type { LlmCall, LlmCallFilter, LlmCallPage, LlmCallPageRequest } from "../domain/llm/llm.ts";
import type { TrafficCall, TrafficCallFilter, TrafficCallPage, TrafficCallPageRequest } from "../domain/traffic/traffic.ts";
import type { PortHolder } from "../domain/net/ports.ts";
import type { BusEvent } from "../shared/events.ts";
import type { IdentitySnapshot, LogsRequest, ReloadResult, StartRequest, StatusSnapshot, TraceResponse } from "../domain/status.ts";
import type { GetShutdownPlan, GetStartupPlan, ResolveStart, RunDoctor } from "./commands.ts";
import type { Report } from "../domain/doctor/types.ts";
import type { UpdateCheck } from "../domain/update.ts";
import type { UpdateApplyResult } from "../ports/update.ts";
import type { TerminalChunk, TerminalSessionInfo } from "../domain/terminal/types.ts";

export type DaemonClient = {
  call(method: string, params: unknown, timeoutMs?: number): Promise<unknown>;
  onEvent(handler: (event: BusEvent) => void): () => void;
  close(): void;
  compat: { compatible: boolean; legacy: boolean; daemonVersion?: string; daemonProtocol?: number };
};

/** The controller contract consumed by presentation, independent of its RPC transport. */
export type Controller = {
  cfg: DevctlConfig;
  client?: DaemonClient;
  previousPersisted?: PersistedState;
  start(req: StartRequest): Promise<Plan>;
  stop(services: string[]): Promise<void>;
  restart(services: string[], cascade?: boolean): Promise<void>;
  runTask(name: string): Promise<{ task: string; code: number; stdout: string; stderr: string }>;
  openTaskTerminal(name: string, cols: number, rows: number): Promise<TerminalSessionInfo>;
  readTaskTerminal(id: string, offset: number): Promise<TerminalChunk>;
  writeTaskTerminal(id: string, data: string): Promise<void>;
  resizeTaskTerminal(id: string, cols: number, rows: number): Promise<void>;
  closeTaskTerminal(id: string): Promise<void>;
  execService(service: string, command: string[], printEnv?: boolean): Promise<{ service: string; code: number; stdout: string; stderr: string; environment?: Record<string, string> }>;
  status(): Promise<StatusSnapshot>;
  refreshAuth(): Promise<IdentitySnapshot>;
  configSnapshot(): Promise<DevctlConfig>;
  logs(req: LogsRequest): Promise<LogEvent[]>;
  logsPage(req: LogFilter & LogPageRequest): Promise<LogPage>;
  logsStats(req: LogFilter): Promise<LogFacets>;
  getTrace(traceId: string): Promise<TraceResponse>;
  traceRequest(requestId: string): Promise<TraceResponse>;
  llmCallsPage(req: LlmCallFilter & LlmCallPageRequest): Promise<LlmCallPage>;
  getLlmCall(id: string): Promise<LlmCall | undefined>;
  trafficCallsPage(req: TrafficCallFilter & TrafficCallPageRequest): Promise<TrafficCallPage>;
  getTrafficCall(id: string): Promise<TrafficCall | undefined>;
  proxyStart(): Promise<void>;
  proxyStop(): Promise<void>;
  mcpStart(opts?: { port?: number }): Promise<void>;
  mcpStop(): Promise<void>;
  mcpRotate(): Promise<void>;
  webStart(): Promise<{ url: string }>;
  webStop(): Promise<void>;
  webRotate(): Promise<{ url: string }>;
  mcpSetTools(disabled: readonly string[]): Promise<string[]>;
  reload(): Promise<ReloadResult>;
  setServiceEnvironment(service: string, name: string): Promise<{ service: string; env: string }>;
  invalidateAuth(): Promise<void>;
  onEvent(handler: (ev: BusEvent) => void): () => void;
  close(opts?: { detach?: boolean; shutdownSupervisor?: boolean }): Promise<void>;
  shutdown(opts: { stopServices: boolean }): Promise<void>;
};

export type DaemonLauncher = (repoRoot: string, configPath: string) => Promise<void>;

/** Client-side use cases and local operations supplied by the composition root. */
export type ClientRuntime = {
  loadTuiConfig(startDir: string, yamlKeymap?: TuiKeybinds): TuiConfig;
  saveTuiPreferences(partial: TuiPreferencePatch, opts?: SaveTuiPreferencesOpts): string;
  resolveTuiOverridePath(startDir?: string): string | undefined;
  userTuiConfigPath(): string;
  repoTuiConfigPath(repoRoot: string): string;
  patchRepoLocalConfig(repoRoot: string, patch: LocalWebPatch): string;
  listSessions(root?: string): string[];
  loadSessionEvents(session: string, root?: string): LogEvent[];
  loadSessionTail(session: string, root?: string, maxRecords?: number, maxBytes?: number): LogEvent[];
  /** One page of a persisted session by plain-seq cursor, read within a bounded budget. */
  loadSessionPage(session: string, filter: LogFilter, page: LogPageRequest, root?: string): LogPage;
  load(startDir: string, explicit: string, opts?: { overlay?: string; candidateText?: string }): DevctlConfig;
  loadOrEmpty(startDir: string, explicit: string, opts?: { overlay?: string; candidateText?: string }): DevctlConfig;
  loadPath(repoRoot: string, configPath: string, opts?: { candidateText?: string; overlay?: string }): DevctlConfig;
  validate(cfg: DevctlConfig): string[];
  validateConfigText(repoRoot: string, configPath: string, text: string): string[];
  discover(startDir: string, explicit: string): { repoRoot: string; configPath: string };
  configDiff(cfg: DevctlConfig): ConfigDiffEntry[];
  detectGoogle(project: string, repoRoot?: string): Promise<GoogleStatus>;
  loginGoogle(): Promise<void>;
  logoutGoogle(): Promise<void>;
  refreshUserToken(identity?: string): Promise<{ identity: string; expiresAt: Date }>;
  runDoctor: RunDoctor;
  getStartupPlan: GetStartupPlan;
  getShutdownPlan: GetShutdownPlan;
  resolveStart: ResolveStart;
  formatDoctor(report: Report): string;
  openController(startDir: string, configPath: string, startSupervisor: boolean, opts?: { allowMissingConfig?: boolean }): Promise<Controller>;
  openAttach(startDir: string, configPath: string): Promise<Controller>;
  openTui(startDir: string, configPath: string): Promise<Controller>;
  findDaemon(startDir: string, explicitRepo: string, explicitConfig?: string): Promise<{ repoRoot: string; client?: DaemonClient; notice?: string }>;
  // Parallel stacks (#117): the port-slot registry under DEVCTL_HOME.
  listInstances(): InstanceSlot[];
  releaseInstance(repoRoot: string): void;
  processAlive(pid: number): boolean;
  /** True while the repository's daemon answers or a live process holds its lock, however slowly it answers. */
  daemonRunning(repoRoot: string): Promise<boolean>;
  /** Signal a lock holder that did not answer, including an older daemon. */
  forceStopDaemon(repoRoot: string): boolean;
  assertMethodAllowed(client: DaemonClient, method: string): void;
  readPersistedState(repoRoot: string): PersistedState | undefined;
  /** The watchdog's record of the last daemon it stopped as wedged. */
  readWedge(repoRoot: string): WedgeRecord | undefined;
  rotateMcpToken(repoRoot: string): string;
  rotateWebToken(repoRoot: string): string;
  mcpTokenAgeMs(repoRoot: string): number | undefined;
  bootstrapLogPath(repoRoot: string): string;
  exportsDir(): string;
  resolveExportPath(input?: string): string;
  writeLogExport(path: string, events: LogEvent[]): void;
  openInFileManager(path: string): void;
  // Re-checks the holder first; "already-free" when nothing holds the port now.
  // Refuses a holder that belongs to a stack other than repoRoot's.
  freePort(holder: PortHolder, repoRoot: string): Promise<"stopped" | "already-free">;
  createStarterConfig(repo: string, name?: string, project?: string, profile?: string, force?: boolean): string;
  runSetup(startDir: string, explicitConfig?: string, force?: boolean): Promise<void>;
  readTextFile(path: string): string;
  writeTextFile(path: string, text: string): void;
  // Owner-only (0600), parent directories created: for files holding a token.
  writeSecretFile(path: string, text: string): void;
  // The test/CI harness (#118): run a command with live output, and pack a bundle.
  runForeground(command: readonly string[], env: Record<string, string>, cwd: string): Promise<number>;
  archiveDirectory(dir: string, file: string): void;
  removePath(path: string): void;
  fileExists(path: string): boolean;
  checkUpdate(): Promise<UpdateCheck>;
  applyUpdate(command: readonly string[], inherit?: boolean): Promise<UpdateApplyResult>;
  formatUpdateStatus(result: UpdateCheck): string;
};
