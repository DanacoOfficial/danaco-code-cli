// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Protokół komunikacji z demonem zadań w tle. Żądania i zlecenia pochodzą z zewnątrz, więc każdy
// odczyt waliduje kształt danych i zwraca `undefined` albo błąd zamiast przyjmować dane wprost.

import { DanacoError, err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";

/** Wersja protokołu demona i rejestru procesów roboczych; żądania w innej wersji są odrzucane. */
const PROTOCOL_VERSION = 1;

const SHORT_ID = /^[a-f0-9]{8}$/;

const CLOUD_SESSION_ID = /^(?:cse|session)_[A-Za-z0-9_-]{1,128}$/;

type KillSignal = "SIGTERM" | "SIGKILL";

const KILL_SIGNALS: readonly string[] = ["SIGTERM", "SIGKILL"];

const LEASE_CLOSING_REASONS = [
  "upgrade",
  "service_recall",
  "displaced",
  "yield",
  "shutdown_op",
  "idle_exit",
  "bg_manager_failed",
  "signal",
  "unknown",
] as const;

type LeaseClosingReason = (typeof LEASE_CLOSING_REASONS)[number];

type DispatchLaunch =
  | { mode: "prompt"; args: string[]; restoresTranscript?: boolean }
  | {
      mode: "resume";
      sessionId: string;
      transcriptPath?: string;
      fork: boolean;
      flagArgs: string[];
      restoresTranscript?: boolean;
    }
  | { mode: "exec"; cmd: string; args: string[] };

interface DispatchSeed {
  intent: string;
  name?: string;
}

interface DispatchWorktree {
  path: string;
  ownershipToken: string;
}

interface Dispatch {
  proto: number;
  short: string;
  nonce?: string;
  sessionId: string;
  createdAt: number;
  source: string;
  cwd: string;
  launch: DispatchLaunch;
  env: Record<string, string>;
  isolation: "none" | "worktree";
  respawnFlags: string[];
  attachStallRespawns?: number;
  agent?: string;
  routine?: string;
  seed?: DispatchSeed;
  cols?: number;
  rows?: number;
  dispatchEntrypoint?: string;
  reattachEnv?: Record<string, string>;
  worktree?: DispatchWorktree;
  gatewayRouted?: boolean;
  gatewayMarkUnreadable?: string;
  wakes?: boolean;
  fromRoster?: boolean;
}

interface LeaseClient {
  label: string;
  cwd: string;
  pid: number;
  cloudSessionId?: string;
}

type DaemonOp =
  | { proto: number; op: "ping" | "nudge" | "yield" | "leases" | "list" }
  | { proto: number; op: "lease"; client?: LeaseClient }
  | { proto: number; op: "await-ack"; short: string; nonce?: string; timeoutMs: number }
  | { proto: number; op: "dispatch"; d: Dispatch; timeoutMs: number; auth?: string }
  | { proto: number; op: "has" | "respawn-stale"; short: string }
  | { proto: number; op: "check-credential"; pin: string; fromSettings?: string[]; auth?: string }
  | {
      proto: number;
      op: "kill";
      short: string;
      signal?: KillSignal;
      handoff?: boolean;
      evict?: boolean;
    }
  | { proto: number; op: "reply"; short: string; text: string; auth?: string; nextTurn?: boolean }
  | { proto: number; op: "subscribe"; short: string; tail?: number }
  | {
      proto: number;
      op: "attach";
      short: string;
      auth?: string;
      cols: number;
      rows: number;
      attachId?: string;
      caps?: Record<string, unknown>;
      holdingFrame?: boolean;
    }
  | { proto: number; op: "resize"; short: string; cols: number; rows: number; attachId?: string }
  | { proto: number; op: "ensure-spare"; cwd: string }
  | {
      proto: number;
      op: "permission-response";
      short: string;
      requestId: string;
      allow: boolean;
      auth?: string;
    }
  | { proto: number; op: "shutdown"; reapWorkers?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isShort(value: unknown): value is string {
  return typeof value === "string" && SHORT_ID.test(value);
}

function isCells(value: unknown, maxCells: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxCells;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.every((item) => typeof item === "string") ? (value as string[]) : undefined;
}

function parseLaunch(raw: unknown): DispatchLaunch | undefined {
  if (!isRecord(raw)) return undefined;
  const restores =
    typeof raw.restoresTranscript === "boolean"
      ? { restoresTranscript: raw.restoresTranscript }
      : {};
  if (raw.mode === "prompt") {
    const args = stringList(raw.args);
    return args ? { mode: "prompt", args, ...restores } : undefined;
  }
  if (raw.mode === "resume") {
    const flagArgs = stringList(raw.flagArgs);
    if (typeof raw.sessionId !== "string" || typeof raw.fork !== "boolean" || !flagArgs) {
      return undefined;
    }
    const transcript =
      typeof raw.transcriptPath === "string" ? { transcriptPath: raw.transcriptPath } : {};
    const sessionId = raw.sessionId;
    return { mode: "resume", sessionId, fork: raw.fork, flagArgs, ...transcript, ...restores };
  }
  if (raw.mode === "exec") {
    const args = stringList(raw.args);
    return typeof raw.cmd === "string" && args ? { mode: "exec", cmd: raw.cmd, args } : undefined;
  }
  return undefined;
}

/** Brak pola oznacza puste środowisko, a niepoprawny kształt pola daje `undefined`. */
function parseEnv(raw: unknown): Record<string, string> | undefined {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return undefined;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") return undefined;
    env[key] = value;
  }
  return env;
}

function parseSeed(raw: unknown): DispatchSeed | undefined {
  if (!isRecord(raw) || typeof raw.intent !== "string") return undefined;
  return { intent: raw.intent, ...(typeof raw.name === "string" ? { name: raw.name } : {}) };
}

function parseWorktree(raw: unknown): DispatchWorktree | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.path !== "string" || typeof raw.ownershipToken !== "string") return undefined;
  return { path: raw.path, ownershipToken: raw.ownershipToken };
}

function optionalOf(value: unknown, type: "boolean" | "string"): boolean {
  return value === undefined || typeof value === type;
}

/** Błędny typ pola dodatkowego unieważnia zlecenie, ale nieznany punkt wejścia jest pomijany. */
function parseDispatchExtras(raw: Record<string, unknown>): Partial<Dispatch> | undefined {
  const reattachEnv = raw.reattachEnv === undefined ? undefined : parseEnv(raw.reattachEnv);
  const worktree = raw.worktree === undefined ? undefined : parseWorktree(raw.worktree);
  if (raw.reattachEnv !== undefined && !reattachEnv) return undefined;
  if (raw.worktree !== undefined && !worktree) return undefined;
  if (!optionalOf(raw.gatewayRouted, "boolean") || !optionalOf(raw.wakes, "boolean")) {
    return undefined;
  }
  if (!optionalOf(raw.fromRoster, "boolean")) return undefined;
  if (!optionalOf(raw.gatewayMarkUnreadable, "string")) return undefined;
  const entrypoint = raw.dispatchEntrypoint;
  const mark = raw.gatewayMarkUnreadable;
  return {
    ...(typeof entrypoint === "string" ? { dispatchEntrypoint: entrypoint } : {}),
    ...(reattachEnv ? { reattachEnv } : {}),
    ...(worktree ? { worktree } : {}),
    ...(typeof raw.gatewayRouted === "boolean" ? { gatewayRouted: raw.gatewayRouted } : {}),
    ...(typeof mark === "string" ? { gatewayMarkUnreadable: mark } : {}),
    ...(typeof raw.wakes === "boolean" ? { wakes: raw.wakes } : {}),
    ...(typeof raw.fromRoster === "boolean" ? { fromRoster: raw.fromRoster } : {}),
  };
}

/** Pominięte pola opcjonalne mają wartości domyślne: źródło `fleet`, izolacja `none`, brak flag. */
function parseDispatch(raw: unknown, maxCells: number): Dispatch | undefined {
  if (!isRecord(raw) || raw.proto !== PROTOCOL_VERSION || !isShort(raw.short)) return undefined;
  if (typeof raw.sessionId !== "string" || typeof raw.createdAt !== "number") return undefined;
  if (typeof raw.cwd !== "string") return undefined;
  const launch = parseLaunch(raw.launch);
  const env = parseEnv(raw.env);
  const isolation = raw.isolation ?? "none";
  const respawnFlags = raw.respawnFlags === undefined ? [] : stringList(raw.respawnFlags);
  if (!launch || !env || !respawnFlags) return undefined;
  if (isolation !== "none" && isolation !== "worktree") return undefined;
  if (raw.nonce !== undefined && !isShort(raw.nonce)) return undefined;
  if (raw.cols !== undefined && !isCells(raw.cols, maxCells)) return undefined;
  if (raw.rows !== undefined && !isCells(raw.rows, maxCells)) return undefined;
  if (raw.seed !== undefined && parseSeed(raw.seed) === undefined) return undefined;
  const stalls = raw.attachStallRespawns;
  if (stalls !== undefined && !(typeof stalls === "number" && Number.isInteger(stalls))) {
    return undefined;
  }
  const extras = parseDispatchExtras(raw);
  if (!extras) return undefined;
  const seed = parseSeed(raw.seed);
  return {
    proto: PROTOCOL_VERSION,
    short: raw.short,
    sessionId: raw.sessionId,
    createdAt: raw.createdAt,
    source: typeof raw.source === "string" ? raw.source : "fleet",
    cwd: raw.cwd,
    launch,
    env,
    isolation,
    respawnFlags,
    ...(isShort(raw.nonce) ? { nonce: raw.nonce } : {}),
    ...(typeof stalls === "number" ? { attachStallRespawns: stalls } : {}),
    ...(typeof raw.agent === "string" ? { agent: raw.agent } : {}),
    ...(typeof raw.routine === "string" ? { routine: raw.routine } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(typeof raw.cols === "number" ? { cols: raw.cols } : {}),
    ...(typeof raw.rows === "number" ? { rows: raw.rows } : {}),
    ...extras,
  };
}

/**
 * Etykieta klienta może mieć najwyżej 64 znaki. Błędny katalog i identyfikator procesu są
 * zastępowane wartościami neutralnymi, aby niepełne dane klienta nie blokowały dzierżawy.
 */
function parseLeaseClient(raw: unknown): LeaseClient | undefined {
  if (!isRecord(raw) || typeof raw.label !== "string" || raw.label.length > 64) return undefined;
  const cwdValid = typeof raw.cwd === "string" && raw.cwd.length <= 4096;
  const pidValid = typeof raw.pid === "number" && Number.isInteger(raw.pid) && raw.pid > 0;
  const cloud = raw.cloudSessionId;
  return {
    label: raw.label,
    cwd: cwdValid ? (raw.cwd as string) : "(not shown)",
    pid: pidValid ? (raw.pid as number) : 0,
    ...(typeof cloud === "string" && CLOUD_SESSION_ID.test(cloud) ? { cloudSessionId: cloud } : {}),
  };
}

type FieldKind = "short" | "string" | "number" | "boolean" | "cells" | "signal" | "strings";

interface FieldSpec {
  name: string;
  kind: FieldKind;
  optional?: true;
  maxLength?: number;
  maxItems?: number;
}

const SHORT_FIELD: FieldSpec = { name: "short", kind: "short" };

const AUTH_FIELD: FieldSpec = { name: "auth", kind: "string", optional: true };

/** Pola złożone (`d`, `client`, `caps`) są odczytywane osobno. */
const OP_FIELDS: Record<string, readonly FieldSpec[]> = {
  ping: [],
  nudge: [],
  yield: [],
  lease: [],
  leases: [],
  "await-ack": [
    SHORT_FIELD,
    { name: "nonce", kind: "short", optional: true },
    { name: "timeoutMs", kind: "number" },
  ],
  dispatch: [{ name: "timeoutMs", kind: "number" }, AUTH_FIELD],
  list: [],
  has: [SHORT_FIELD],
  "check-credential": [
    { name: "pin", kind: "string", maxLength: 200 },
    { name: "fromSettings", kind: "strings", optional: true, maxLength: 64, maxItems: 4 },
    AUTH_FIELD,
  ],
  kill: [
    SHORT_FIELD,
    { name: "signal", kind: "signal", optional: true },
    { name: "handoff", kind: "boolean", optional: true },
    { name: "evict", kind: "boolean", optional: true },
  ],
  reply: [
    SHORT_FIELD,
    { name: "text", kind: "string" },
    AUTH_FIELD,
    { name: "nextTurn", kind: "boolean", optional: true },
  ],
  subscribe: [SHORT_FIELD, { name: "tail", kind: "number", optional: true }],
  attach: [
    SHORT_FIELD,
    AUTH_FIELD,
    { name: "cols", kind: "cells" },
    { name: "rows", kind: "cells" },
    { name: "attachId", kind: "string", optional: true },
    { name: "holdingFrame", kind: "boolean", optional: true },
  ],
  resize: [
    SHORT_FIELD,
    { name: "cols", kind: "cells" },
    { name: "rows", kind: "cells" },
    { name: "attachId", kind: "string", optional: true },
  ],
  "ensure-spare": [{ name: "cwd", kind: "string" }],
  "permission-response": [
    SHORT_FIELD,
    { name: "requestId", kind: "string" },
    { name: "allow", kind: "boolean" },
    AUTH_FIELD,
  ],
  "respawn-stale": [SHORT_FIELD],
  shutdown: [{ name: "reapWorkers", kind: "boolean", optional: true }],
};

function fieldValid(spec: FieldSpec, value: unknown, maxCells: number): boolean {
  switch (spec.kind) {
    case "short":
      return isShort(value);
    case "string":
      return typeof value === "string" && value.length <= (spec.maxLength ?? Infinity);
    case "number":
      return typeof value === "number" && !Number.isNaN(value);
    case "boolean":
      return typeof value === "boolean";
    case "cells":
      return isCells(value, maxCells);
    case "signal":
      return typeof value === "string" && KILL_SIGNALS.includes(value);
    case "strings": {
      const list = stringList(value);
      if (!list || list.length > (spec.maxItems ?? Infinity)) return false;
      return list.every((item) => item.length <= (spec.maxLength ?? Infinity));
    }
  }
}

function opError(code: string, message: string): Result<never, DanacoError> {
  return err(new DanacoError(code, message));
}

function parseDaemonOp(raw: unknown, maxCells: number): Result<DaemonOp, DanacoError> {
  if (!isRecord(raw) || typeof raw.op !== "string") {
    return opError("daemon_op_invalid", "The daemon request has no op.");
  }
  if (raw.proto !== PROTOCOL_VERSION) {
    return opError("daemon_proto_unsupported", "The daemon request uses an unsupported protocol.");
  }
  const specs = Object.hasOwn(OP_FIELDS, raw.op) ? OP_FIELDS[raw.op] : undefined;
  if (specs === undefined) {
    return opError("daemon_op_unknown", "The daemon op is not recognised: " + raw.op);
  }
  const out: Record<string, unknown> = { proto: raw.proto, op: raw.op };
  for (const spec of specs) {
    const value = raw[spec.name];
    if (value === undefined && spec.optional) continue;
    if (!fieldValid(spec, value, maxCells)) {
      return opError("daemon_op_field", "The daemon op " + raw.op + " has an invalid " + spec.name);
    }
    out[spec.name] = value;
  }
  if (raw.op === "dispatch") {
    const dispatch = parseDispatch(raw.d, maxCells);
    if (!dispatch) return opError("daemon_op_field", "The daemon op dispatch has an invalid d");
    out.d = dispatch;
  }
  if (raw.op === "lease" && raw.client !== undefined) {
    const client = parseLeaseClient(raw.client);
    if (!client) return opError("daemon_op_field", "The daemon op lease has an invalid client");
    out.client = client;
  }
  if (raw.op === "attach" && isRecord(raw.caps)) out.caps = raw.caps;
  return ok(out as unknown as DaemonOp);
}

type DaemonErrorClass = "respawning" | "unreachable" | "stalled" | "kicked" | "other";

const SESSION_OPENED_ELSEWHERE = "Session opened in another window";

/** Odmowa ponownego uruchomienia przez wznowienie rozmowy otwartej w innym procesie Code CLI. */
const RESUME_SESSION_LIVE_ELSEWHERE = "resume_session_live_elsewhere";

const SESSION_LIVE_ELSEWHERE_DETAIL =
  "This conversation is already open in another running Danaco Code session — use that one, or close it and try again";

const RESPAWNING_ERROR = /ERESPAWNING|ESTARTING/;

const UNREACHABLE_ERROR = /\bE(?:NOENT|CONNREFUSED|CONNRESET)\b|control socket closed/;

const STALLED_ERROR = /ESTALLED|EUNVERIFIED|EHOSTDEAD/;

const KICKED_ERROR = /^EKICKED:\s*/;

const ERROR_CODE_PREFIX = /^E[A-Z]+:/;

const SESSION_TABS_ID = /^[a-f0-9]{32}$/;

function classifyDaemonError(message: string): DaemonErrorClass {
  if (KICKED_ERROR.test(message)) return "kicked";
  if (RESPAWNING_ERROR.test(message)) return "respawning";
  if (STALLED_ERROR.test(message)) return "stalled";
  if (UNREACHABLE_ERROR.test(message)) return "unreachable";
  return "other";
}

function hasErrorCode(message: string): boolean {
  return ERROR_CODE_PREFIX.test(message);
}

function formatDaemonError(code: string, tabs: string | undefined, message: string): string {
  const withTabs = tabs !== undefined && SESSION_TABS_ID.test(tabs);
  return withTabs ? code + ":" + tabs + ": " + message : code + ": " + message;
}

export {
  PROTOCOL_VERSION,
  SHORT_ID,
  CLOUD_SESSION_ID,
  KILL_SIGNALS,
  LEASE_CLOSING_REASONS,
  SESSION_OPENED_ELSEWHERE,
  RESUME_SESSION_LIVE_ELSEWHERE,
  SESSION_LIVE_ELSEWHERE_DETAIL,
  isRecord,
  isShort,
  isCells,
  parseLaunch,
  parseDispatch,
  parseLeaseClient,
  parseDaemonOp,
  classifyDaemonError,
  hasErrorCode,
  formatDaemonError,
};
export type {
  KillSignal,
  LeaseClosingReason,
  DispatchLaunch,
  DispatchSeed,
  DispatchWorktree,
  Dispatch,
  LeaseClient,
  DaemonOp,
  DaemonErrorClass,
};
