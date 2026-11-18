// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł obiektu pulpitu sesji (port session_summary.build). Odpowiada za liczniki z dziennika,
// trwające wywołania, zadania, zadania w tle, agentów, ostatnie zdarzenia, wyniki i ostrzeżenia.

import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { userInfo, hostname } from "node:os";
import { clip, iso, lastEvents } from "./activity.ts";
import type { ActivityEvent } from "./activity.ts";
import { mask } from "./guard.ts";
import { readState } from "./taskfiles.ts";
import type { StateCounters } from "./taskfiles.ts";
import type { EnvSource } from "../../config/index.ts";
import type { SessionSettings } from "./config.ts";

// --- Kształt obiektu pulpitu ---
/** Liczniki dziennika: wywołania, statusy, maskowania, ucięcia i znacznik liczenia częściowego. */
interface SummaryCounters {
  calls: number;
  ok: number;
  unchanged: number;
  error: number;
  denied: number;
  limit: number;
  exited: number;
  stopped: number;
  masked: number;
  truncated: number;
  partial: boolean;
}

/** Trwające wywołanie bez zdarzenia końca. */
interface RunningCall {
  tool: string;
  target: string;
  since: string;
  progress_pct: number | null;
}

/** Obiekt pulpitu sesji (zawartość `session.json`). */
interface SessionSummary {
  schema_version: number;
  generated_at: string;
  session: string;
  account: string;
  server: string;
  counters: SummaryCounters;
  running: RunningCall[];
  tasks: StateCounters;
  jobs: Record<string, unknown>[];
  agents: Record<string, unknown>[];
  last_events: string[];
  results_dir: string;
  results: { files: number; reports: number; overflow: number };
  warnings: string[];
  [key: string]: unknown;
}

/**
 * Wejście budowy pulpitu: katalog sesji, identyfikator, chwila, liczba wierszy dziennika i
 * ustawienia.
 */
interface BuildInput {
  sessionDir: string;
  session: string;
  nowMs: number;
  limitEvents: number;
  settings: SessionSettings;
  env: EnvSource;
}

/** Numer schematu obiektu pulpitu. */
const SCHEMA_VERSION = 1;
/** Statusy zliczane licznikami. */
const STATUS_COUNTERS = ["ok", "unchanged", "error", "denied", "limit", "exited", "stopped"] as const;

// --- Ścieżki źródeł ---
/** Katalog tymczasowy z przekazanego środowiska: `TMPDIR`, `TEMP`, `TMP`, a bez nich `/tmp`. */
function tempDir(env: EnvSource): string {
  return env.TMPDIR || env.TEMP || env.TMP || "/tmp";
}

/**
 * Katalog `$DANACO_SESSION`, gdy istnieje i konto ma w nim prawo zapisu; pusty napis w przeciwnym
 * razie.
 */
function writableSessionDir(env: EnvSource): string {
  const base = (env.DANACO_SESSION ?? "").trim();
  if (base === "") return "";
  try {
    if (!statSync(base).isDirectory()) return "";
    accessSync(base, constants.W_OK | constants.X_OK);
  } catch {
    return "";
  }
  return base;
}

/**
 * Plik stanu zadań sesji: `TASKS_DIR`, a bez niej `$DANACO_SESSION/tasks` (gdy katalog jest
 * zapisywalny albo jeszcze nie istnieje) albo `<TMPDIR>/danaco-tools/tasks`.
 */
function tasksStatePath(sessionName: string, settings: SessionSettings, env: EnvSource): string {
  const explicit = settings.TASKS_DIR;
  const sessionBase = (env.DANACO_SESSION ?? "").trim();
  let base: string;
  if (explicit !== undefined && explicit !== "") base = explicit;
  else if (sessionBase !== "" && (writableSessionDir(env) !== "" || !existsSync(sessionBase))) base = join(sessionBase, "tasks");
  else base = join(tempDir(env), "danaco-tools", "tasks");
  return join(base, sessionName + ".json");
}

// --- Dziennik: liczniki i trwające wywołania ---
/** Stan przebiegu po dzienniku: liczniki i otwarte wywołania. */
interface Scan {
  counters: SummaryCounters;
  open: Map<string, ActivityEvent>;
}

/** Pusty stan przebiegu. */
function freshScan(): Scan {
  return { counters: { calls: 0, ok: 0, unchanged: 0, error: 0, denied: 0, limit: 0, exited: 0, stopped: 0, masked: 0, truncated: 0, partial: false }, open: new Map() };
}

/**
 * Wlicza zdarzenie: `running` otwiera wywołanie (po `corr`/`ref`), inne zamykają je i zasilają
 * liczniki.
 */
function absorb(scan: Scan, event: ActivityEvent, runningKeep: number): void {
  const status = event.status;
  if (status === "running") {
    const keys = [event.corr, event.ref].filter((key): key is string => typeof key === "string" && key !== "");
    for (const key of keys.length > 0 ? keys : ["seq-" + String(event.seq)]) scan.open.set(key, event);
    while (scan.open.size > runningKeep) {
      const oldest = scan.open.keys().next().value;
      if (oldest === undefined) break;
      scan.open.delete(oldest);
    }
    return;
  }
  scan.counters.calls += 1;
  if (status !== undefined && (STATUS_COUNTERS as readonly string[]).includes(status)) scan.counters[status as (typeof STATUS_COUNTERS)[number]] += 1;
  if ((event.detail ?? []).some((line) => String(line).startsWith("zamaskowano"))) scan.counters.masked += 1;
  if (event.truncated) scan.counters.truncated += 1;
  const ended = new Set([event.corr, event.ref].filter((key): key is string => typeof key === "string" && key !== ""));
  for (const [key, item] of [...scan.open]) {
    const own = new Set([String(item.corr ?? ""), String(item.ref ?? "")]);
    if (ended.has(key) || [...own].some((candidate) => ended.has(candidate))) scan.open.delete(key);
  }
}

/**
 * Przebieg po `activity.jsonl`: czyta najwyżej `scanLimit` bajtów od końca (pierwszy niepełny
 * wiersz pomijany, `partial` = true), pomija uszkodzony i niedokończony ostatni wiersz.
 */
function scanEvents(sessionDir: string, settings: SessionSettings): Scan {
  const scan = freshScan();
  const path = join(sessionDir, "activity.jsonl");
  let data: Buffer;
  try {
    data = readFileSync(path);
  } catch {
    return scan;
  }
  let partialStart = false;
  if (data.length > settings.SCAN_LIMIT) {
    data = data.subarray(data.length - settings.SCAN_LIMIT);
    partialStart = true;
    scan.counters.partial = true;
  }
  if (partialStart) data = data.subarray(data.indexOf(10) + 1);
  const end = data.lastIndexOf(10) + 1;
  for (const raw of data.subarray(0, end).toString("utf8").split("\n")) {
    if (raw.trim() === "") continue;
    try {
      const event: unknown = JSON.parse(raw);
      if (typeof event === "object" && event !== null && !Array.isArray(event)) absorb(scan, event as ActivityEvent, settings.RUNNING_KEEP);
    } catch {
      continue;
    }
  }
  return scan;
}

/** Trwające wywołania przebiegu jako pozycje `running`. */
function running(scan: Scan): RunningCall[] {
  return [...scan.open.values()].map((event) => ({ tool: event.tool ?? "", target: event.target ?? "", since: event.ts ?? "", progress_pct: null }));
}

// --- Pliki wyników i źródła list ---
/** Liczba plików w drzewie katalogu; brak katalogu daje 0. */
function countFiles(directory: string): number {
  try {
    return readdirSync(directory, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).length;
  } catch {
    return 0;
  }
}

/** Katalog domowy konta procesu; błąd odczytu daje pusty napis. */
function homeDir(): string {
  try {
    return userInfo().homedir;
  } catch {
    return "";
  }
}

/** Liczba plików `.txt` nadwyżek wyników w `<TMPDIR>/danaco-tools-results`. */
function overflowCount(env: EnvSource): number {
  const base = env.TMPDIR || join(env.HOME || homeDir(), ".cache");
  try {
    return readdirSync(join(base, "danaco-tools-results")).filter((name) => name.endsWith(".txt")).length;
  } catch {
    return 0;
  }
}

/**
 * Lista obiektów z pliku JSON w katalogu sesji; brak pliku, błąd albo inna struktura dają pustą
 * listę.
 */
function readList(path: string): Record<string, unknown>[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed) ? parsed.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null) : [];
  } catch {
    return [];
  }
}

/** Ostrzeżenia pulpitu z liczników, zadań i zadań w tle. */
function warnings(counters: SummaryCounters, tasks: StateCounters, jobs: Record<string, unknown>[]): string[] {
  const result: string[] = [];
  if (counters.truncated) result.push("results truncated: " + counters.truncated);
  if (tasks.overdue) result.push("tasks overdue: " + tasks.overdue);
  const lost = jobs.filter((job) => job.state === "lost").length;
  if (lost) result.push("background jobs lost: " + lost);
  if (counters.partial) result.push("counters from the last 20 MB of the log");
  return result;
}

// --- Czyszczenie napisów i budowa ---
/** Kopia struktury z napisami po maskowaniu i przyciętymi do `textLimit`. */
function clean<T>(value: T, textLimit: number): T {
  if (typeof value === "string") {
    const masked = mask(value);
    return (masked.length <= textLimit ? masked : clip(masked, textLimit)) as T;
  }
  if (Array.isArray(value)) return value.map((item) => clean(item, textLimit)) as T;
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) result[key] = clean(item, textLimit);
    return result as T;
  }
  return value;
}

/** Konto procesu: `DANACO_ACCOUNT` albo nazwa konta systemowego. */
function account(env: EnvSource): string {
  const name = (env.DANACO_ACCOUNT ?? "").trim();
  if (name !== "") return name;
  try {
    return userInfo().username;
  } catch {
    return "";
  }
}

/**
 * Buduje obiekt pulpitu z plików katalogu sesji; nie zapisuje niczego. Sekcje `jobs` i `agents`
 * pochodzą z plików `JOBS_FILE` i `AGENTS_FILE` katalogu sesji; brak pliku daje pustą sekcję.
 */
function build(input: BuildInput): SessionSummary {
  const { sessionDir, session, nowMs, limitEvents, settings, env } = input;
  const name = basename(sessionDir);
  const scan = scanEvents(sessionDir, settings);
  const tasks = readState(tasksStatePath(name, settings, env), nowMs);
  const jobs = readList(join(sessionDir, settings.JOBS_FILE));
  const document: SessionSummary = {
    schema_version: SCHEMA_VERSION,
    generated_at: iso(nowMs),
    session,
    account: account(env),
    server: hostname().split(".")[0] ?? "",
    counters: scan.counters,
    running: running(scan),
    tasks,
    jobs,
    agents: readList(join(sessionDir, settings.AGENTS_FILE)),
    last_events: lastEvents(sessionDir, limitEvents, settings.TAIL_BYTES),
    results_dir: sessionDir,
    results: { files: countFiles(join(sessionDir, "files")), reports: countFiles(join(sessionDir, "reports")), overflow: overflowCount(env) },
    warnings: warnings(scan.counters, tasks, jobs),
  };
  return clean(document, settings.TEXT_LIMIT);
}

/** Czy plik istnieje i jest plikiem zwykłym. */
function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

export { SCHEMA_VERSION, build, tasksStatePath, tempDir, writableSessionDir, scanEvents, clean, isFile };
export type { SessionSummary, SummaryCounters, RunningCall, BuildInput };
