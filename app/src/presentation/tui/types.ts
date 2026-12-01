export type Screen =
  | "dashboard"
  | "services"
  | "detail"
  | "logs"
  | "auth"
  | "credentials"
  | "proxy"
  | "llm"
  | "doctor"
  | "config"
  | "profiles"
  | "setup"
  | "settings"
  | "mcp"
  | "stats"
  | "topology"
  | "tokens";

export type SlashPicker = "commands" | "tasks" | "services";

export type Overlay =
  | "none"
  | "slash"
  | "themes"
  | "help"
  | "confirm"
  | "plan"
  | "leader"
  | "log-details"
  | "config-edit"
  | "route-details"
  | "llm-details"
  | "traffic-details"
  | "scroll-text"
  | "setup-wizard"
  | "trace"
  | "span-details"
  | "env"
  | "log-exclude"
  | "task-terminal";

export type LifecycleKind = "start" | "stop" | "restart";

export type ConfirmKind = "quit" | "start-profile" | "free-port" | "free-ports" | "reload" | "reset-prefs" | "restart-cascade" | "env-restart";

export type ConfirmPort = {
  port: number;
  pid: number;
  process: string;
};

export type ConfirmDetail = {
  port?: number;
  pid?: number;
  process?: string;
  stack?: string;
  services?: string[];
  env?: string;
  ports?: ConfirmPort[];
};

export type FooterHint = {
  key: string;
  label: string;
};

/** Logs search field: closed, typing, or applied as a filter after Enter. */
export type LogSearchMode = "off" | "editing" | "applied";

export type NavItem = {
  id: Screen;
  label: string;
};
