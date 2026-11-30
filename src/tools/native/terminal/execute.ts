// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: execute (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi wspólny przebieg wykonania narzędzi Bash i PowerShell, obejmujący
//   sprawdzenie polecenia przez strażnicę, uzyskanie zgody, uporządkowanie poleceń sesji w kolejce,
//   uruchomienie procesu, przetworzenie jego wyjścia oraz złożenie wyniku z wierszem stanu.
// Zależności: klasa ToolError oraz typy SpawnOutcome, SpawnRequest, ToolContext i ToolResult z modułu
//   wspólnego narzędzi natywnych, moduł safety oraz moduły guard, output, persistent, request,
//   session, state, carried i settings programu Danaco Terminal.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix, resolve } from "node:path";
import { ToolError, describeTransport } from "../core/index.ts";
import type { SpawnOutcome, SpawnRequest, ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import type { Observation } from "../safety/index.ts";
import { guardCommand, programOf, splitSegments } from "./guard.ts";
import { Collector, renderBody } from "./output.ts";
import type { Body, OutputMode } from "./output.ts";
import { DESCRIPTOR_PRELUDE, invalidatePersistent, runPersistent, settlePersistent } from "./persistent.ts";
import type { PersistentCommand } from "./persistent.ts";
import { parseRequest } from "./request.ts";
import type { Input, TerminalRequest } from "./request.ts";
import { BASH_DRIVER, POWERSHELL_DRIVER, REMOTE_BASH_DRIVER, parseMeta, sessionCwd, stateDirectory, takeTurn } from "./session.ts";
import type { Dialect, SessionMeta, Turn } from "./session.ts";
import { compactState } from "./state.ts";
import { readCarried } from "./carried.ts";
import { readTerminalSettings } from "./settings.ts";
import type { TerminalSettings } from "./settings.ts";

/** Stała dotyczy: środowisko wyłączające stronicowanie, pytania i kolory w programach uruchamianych bez terminala. */
const QUIET_ENVIRONMENT: Record<string, string> = { PAGER: "cat", GIT_PAGER: "cat", GIT_TERMINAL_PROMPT: "0", DEBIAN_FRONTEND: "noninteractive", NO_COLOR: "1", TERM: "dumb" };

/** Kod wyjścia kodu prowadzącego, gdy katalog albo limit zasobów nie dał się ustawić. */
const SETUP_FAILED = 125;

const LIMIT_PRELUDE = '[ "$1" -le 0 ] || ulimit -S -v "$1" || exit 125; [ "$2" -le 0 ] || ulimit -S -t "$2" || exit 125; [ "$3" != 1 ] || exec 2>&1; shift 3; exec "$@"';

interface Launch {
  dialect: Dialect;
  request: TerminalRequest;
  settings: TerminalSettings;
  /** Pole dotyczy: ścieżka bezwzględna katalogu stanu sesji terminala. */
  stateDir: string;
  /** Pole dotyczy: klucz stanu sesji: nazwa sesji, a dla celu zdalnego także opis celu. */
  key: string;
  /** Pole dotyczy: katalog roboczy sesji przed poleceniem. */
  baseCwd: string;
  /** Pole dotyczy: katalog zapisany w migawce sesji albo pusty napis. */
  savedCwd: string;
  /** Zmienne korzeni przestrzeni roboczej (`DANACO_WORKSPACE_<ALIAS>`); puste bez przestrzeni. */
  workspaceEnv: Record<string, string>;
  workspace: TerminalWorkspace | null;
  /** Pole dotyczy: katalog jednorazowy z parametru `cwd` albo pusty napis. */
  onceCwd: string;
  /** Czy stan sesji ma zostać zapisany po poleceniu. */
  keep: boolean;
  /** Czy proces polecenia działa w izolacji od katalogów stanu Operatora. */
  isolate: boolean;
  /** Czy polecenie wykonuje się na celu zdalnym: bez migawki stanu sesji, z katalogiem roboczym przenoszonym między poleceniami. */
  remote: boolean;
}

/** Funkcja dotyczy: polecenie bash na celu zdalnym: kod prowadzący bez migawki stanu, limity zasobów ustawiane po stronie celu. */
function buildRemoteSpawn(launch: Launch): SpawnRequest {
  const { request } = launch;
  const cwd = launch.onceCwd !== "" ? launch.onceCwd : launch.baseCwd;
  const nice = request.nice > 0 ? ["nice", "-n", String(request.nice)] : [];
  const env: Record<string, string> = { ...QUIET_ENVIRONMENT, ...launch.workspaceEnv, ...request.env };
  for (const [name, value] of Object.entries(request.env)) env["__DANACO_ENV_" + name] = value;
  const argv = [...nice, "bash", "--noprofile", "--norc", "-c", REMOTE_BASH_DRIVER, "bash", request.command, cwd, String(request.memMb * 1024), String(request.cpuS), request.mergeStderr ? "1" : "0"];
  const spawn: SpawnRequest = { argv, cwd: launch.baseCwd, env, captureChars: 0 };
  if (request.stdin !== undefined) spawn.stdin = request.stdin;
  if (request.timeoutMs !== undefined) spawn.timeoutMs = request.timeoutMs;
  return spawn;
}

function buildSpawn(launch: Launch, context: ToolContext): SpawnRequest {
  const { request, settings } = launch;
  if (launch.remote) return buildRemoteSpawn(launch);
  const keep = launch.keep ? "1" : "0";
  const merge = request.mergeStderr ? "1" : "0";
  const memKb = String(request.memMb * 1024);
  const nice = request.nice > 0 ? ["nice", "-n", String(request.nice)] : [];
  let argv: string[];
  let env: Record<string, string> = { ...QUIET_ENVIRONMENT, ...launch.workspaceEnv, ...request.env };
  if (launch.dialect === "bash") {
    for (const [name, value] of Object.entries(request.env)) env["__DANACO_ENV_" + name] = value;
    argv = [settings.bashProgram, "--noprofile", "--norc", "-c", BASH_DRIVER, "bash", request.command, launch.stateDir, context.call.id, keep, launch.onceCwd, memKb, String(request.cpuS), merge];
  } else {
    const program = [settings.powershellProgram, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL_DRIVER];
    const limited = request.memMb > 0 || request.cpuS > 0 || request.mergeStderr;
    argv = limited ? [settings.bashProgram, "--noprofile", "--norc", "-c", LIMIT_PRELUDE, "bash", memKb, String(request.cpuS), merge, ...program] : program;
    env = { ...env, __DANACO_COMMAND: request.command, __DANACO_STATE: launch.stateDir, __DANACO_ID: context.call.id, __DANACO_KEEP: keep, __DANACO_CWD: launch.onceCwd, __DANACO_ON_ERROR: request.onError };
  }
  const spawn: SpawnRequest = { argv: [...nice, ...argv], cwd: launch.baseCwd, env, captureChars: 0, isolate: launch.isolate };
  if (request.stdin !== undefined) spawn.stdin = request.stdin;
  if (request.timeoutMs !== undefined) spawn.timeoutMs = request.timeoutMs;
  return spawn;
}

/** Czy polecenie zaczyna się od programu budowania albo instalacji z listy Operatora. */
function isQuietCommand(command: string, settings: TerminalSettings): boolean {
  const first = splitSegments(command)[0];
  if (first === undefined) return false;
  const program = programOf(first);
  const text = [program.name, ...program.args].join(" ");
  return settings.quietCommands.some((quiet) => text === quiet || text.startsWith(quiet + " "));
}

function formatSeconds(ms: number): string {
  if (ms < 60_000) return (ms / 1000).toFixed(1) + "s";
  return Math.floor(ms / 60_000) + "m" + String(Math.round((ms % 60_000) / 1000)).padStart(2, "0") + "s";
}

interface Finished {
  outcome: SpawnOutcome;
  collector: Collector;
  meta: SessionMeta | null;
  failed: boolean;
  /** Katalog sesji przed poleceniem; trwały proces sesji zna go dokładniej niż migawka. */
  cwdBefore: string;
}

function stateWord(done: Finished): string {
  const { outcome, meta } = done;
  if (outcome.stopped) return "STOP";
  if (outcome.timedOut) return "TIMEOUT";
  if (outcome.signal !== null) return "SIG " + outcome.signal.replace(/^SIG/, "");
  if (outcome.exitCode !== 0) return "EXIT " + String(outcome.exitCode);
  return (meta?.errors ?? 0) > 0 ? "ERRORS " + String(meta?.errors) : "OK";
}

/** Funkcja dotyczy: tryb treści wyniku: jawny, cichy przy powodzeniu albo wybrany według wyniku polecenia. */
function resolveMode(launch: Launch, done: Finished, budget: number): Exclude<OutputMode, "auto"> {
  const { request, settings } = launch;
  const quiet = request.quiet ?? (request.verbosity === "quiet" || (request.mode === "auto" && isQuietCommand(request.command, settings)));
  if (quiet && !done.failed) return "none";
  if (request.mode !== "auto") return request.mode;
  const { collector } = done;
  const short = collector.complete && collector.lines <= 20 && collector.chars <= budget + 1;
  return done.failed && collector.errors.hits > 0 && !short ? "errors" : "tail";
}

interface Extras {
  launch: Launch;
  overtook: string | null;
  operation: string | null;
  unobserved: number;
  changed: string[] | null;
}

function sessionNote(done: Finished, extras: Extras): string[] {
  const notes: string[] = [];
  const { launch } = extras;
  const cwd = done.meta?.cwd ?? "";
  if (cwd !== "" && cwd !== done.cwdBefore && launch.keep) notes.push("cwd=" + cwd);
  if (launch.keep && done.meta?.saved !== 1 && !done.outcome.stopped && !done.outcome.timedOut) notes.push(done.meta === null ? "stan sesji bez zmian (polecenie zakończyło powłokę)" : "stan sesji bez zmian (sesję przejęło nowsze polecenie)");
  if (extras.overtook !== null) notes.push("wyprzedzono " + extras.overtook);
  return notes;
}

/** Funkcja dotyczy: liczniki wyjścia w wierszu stanu: wiersze, stderr, trafienia filtra, wiersze błędów, postęp. */
function counterParts(done: Finished, request: TerminalRequest): string[] {
  const { collector } = done;
  const parts: string[] = [];
  if (collector.lines > 0) parts.push(collector.lines + "L");
  if (collector.stderrLines > 0 && !request.mergeStderr) parts.push("stderr=" + collector.stderrLines + "L");
  if (collector.matches !== null) parts.push("trafienia=" + collector.matches.hits);
  if (done.failed && collector.errors.hits > 0) parts.push("wiersze_błędów=" + collector.errors.hits);
  if (collector.percent !== null) parts.push(collector.percent + "%");
  return parts;
}

/** Funkcja dotyczy: uwagi wiersza stanu: sesja, limity Operatora, migawka plików. */
function noteParts(done: Finished, extras: Extras): string[] {
  const { request } = extras.launch;
  const parts = sessionNote(done, extras);
  if (done.outcome.exitCode === SETUP_FAILED) parts.push("(nie ustawiono katalogu albo limitu zasobów)");
  if (request.clamped.length > 0) parts.push("limit Operatora: " + request.clamped.join(", "));
  if (done.outcome.lingeredMs !== undefined) parts.push("zadanie trwało do końca procesów odłączonych od polecenia (" + (done.outcome.lingeredMs / 1000).toFixed(1) + "s)");
  if (extras.operation !== null) parts.push("migawka " + extras.operation + " (cofnięcie: Undo)");
  if (extras.unobserved > 0) parts.push("bez migawki: " + extras.unobserved + " plików");
  return parts;
}

function statusLine(done: Finished, extras: Extras): string {
  const { collector, outcome } = done;
  const parts = [stateWord(done), formatSeconds(outcome.durationMs), ...counterParts(done, extras.launch.request), ...noteParts(done, extras)];
  const summary = collector.summaryHits.filter((hit): hit is string => hit !== null);
  const lines = [parts.join(" ") + (summary.length > 0 ? " | " + summary.join(", ") : "")];
  if (extras.changed !== null && extras.changed.length > 0) lines.push("zmienione pliki (" + extras.changed.length + "): " + extras.changed.slice(0, 10).join(", ") + (extras.changed.length > 10 ? " …+" + (extras.changed.length - 10) : ""));
  return lines.join("\n");
}

function pointerLine(omitted: number, done: Finished, merged: boolean): string {
  const { outcome } = done;
  const stderr = !merged && done.collector.stderrLines > 0 ? "; stderr: " + outcome.stderrPath : "";
  return "[pominięto " + omitted + " zn.; pełny wynik: " + outcome.stdoutPath + stderr + "]";
}

function pickFields(data: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  if (fields.length === 0) return data;
  const unknown = fields.filter((field) => !(field in data));
  if (unknown.length > 0) throw new ToolError("invalid_argument", "fields: nieznane pola " + unknown.join(", ") + ".", "Dostępne: " + Object.keys(data).join(", ") + ".");
  return Object.fromEntries(fields.map((field) => [field, data[field]]));
}

function resultData(done: Finished, extras: Extras, body: Body): Record<string, unknown> {
  const { outcome, collector, meta } = done;
  return {
    state: stateWord(done).split(" ")[0],
    exit_code: outcome.exitCode,
    signal: outcome.signal,
    timed_out: outcome.timedOut,
    duration_ms: Math.round(outcome.durationMs),
    lines: collector.lines,
    stderr_lines: collector.stderrLines,
    error_lines: collector.errors.hits,
    errors: meta?.errors ?? 0,
    matches: collector.matches?.hits ?? null,
    progress: collector.percent,
    summary: collector.summaryHits,
    session_name: extras.launch.request.sessionName,
    cwd: meta?.cwd ?? extras.launch.baseCwd,
    state_saved: meta?.saved === 1,
    overtook: extras.overtook,
    operation: extras.operation,
    changed_files: extras.changed,
    stdout_path: outcome.stdoutPath,
    stderr_path: outcome.stderrPath,
    output: body.text,
    omitted: body.omitted,
  };
}

/** Funkcja dotyczy: wynik jako dane strukturalne: obiekt JSON albo wiersze `pole=wartość` dla pól wskazanych przez agenta. */
function structuredText(data: Record<string, unknown>, request: TerminalRequest): string {
  const picked = pickFields(data, request.fields);
  if (request.format === "json") return JSON.stringify(picked);
  return Object.entries(picked)
    .map(([key, value]) => key + "=" + (typeof value === "string" ? value : JSON.stringify(value)))
    .join("\n");
}

/** Składa wynik: wiersz stanu, treść w wybranym trybie w granicach limitu znaków i wskazanie pełnego wyjścia. */
function buildResult(done: Finished, extras: Extras): ToolResult {
  const { request } = extras.launch;
  const { outcome, collector } = done;
  const status = statusLine(done, extras);
  const budget = request.limit - status.length - 1 - pointerLine(collector.chars, done, request.mergeStderr).length - 1;
  const mode = resolveMode(extras.launch, done, budget);
  const body = renderBody(collector, mode, Math.max(0, budget));
  const data = resultData(done, extras, body);
  const exit = { exitCode: outcome.exitCode, signal: outcome.signal };
  if (request.format === "json" || request.fields.length > 0) return { text: structuredText(data, request), data, isError: done.failed, ...exit };
  const pointer = body.omitted > 0 && mode !== "none" && mode !== "summary" ? pointerLine(body.omitted, done, request.mergeStderr) : "";
  const verbose = request.verbosity === "verbose" ? "izolacja stanu Operatora: " + (extras.launch.isolate ? "tak" : "nie") + "\nstdout: " + outcome.stdoutPath + "\nstderr: " + outcome.stderrPath + "\nsesja: " + extras.launch.stateDir : "";
  return { text: [status, body.text, pointer, verbose].filter((part) => part !== "").join("\n"), data, isError: done.failed, ...exit };
}

/** Stan plików repozytorium git w katalogu: ścieżka i znacznik stanu; `null`, gdy katalog nie jest repozytorium. */
async function gitState(context: ToolContext, cwd: string): Promise<Map<string, string> | null> {
  const outcome = await context.spawn({ argv: ["git", "status", "--porcelain", "--untracked-files=all"], cwd, env: { LC_ALL: "C" }, timeoutMs: 15_000 }).catch(() => null);
  if (outcome === null || outcome.exitCode !== 0) return null;
  const state = new Map<string, string>();
  for (const line of outcome.stdout.split("\n")) if (line.length > 3) state.set(line.slice(3), line.slice(0, 2));
  return state;
}

/**
 * Wyznacza wykaz plików repozytorium git zmienionych przez polecenie przez porównanie stanu przed
 * jego uruchomieniem i po nim.
 *
 * @param before Stan plików repozytorium przed poleceniem albo `null`, gdy stanu nie odczytano.
 * @param after Stan plików repozytorium po poleceniu albo `null`, gdy stanu nie odczytano.
 * @returns Posortowany wykaz zmienionych ścieżek albo `null`, gdy któregokolwiek stanu nie odczytano.
 */
function changedBetween(before: Map<string, string> | null, after: Map<string, string> | null): string[] | null {
  if (before === null || after === null) return null;
  const changed = [...after].filter(([path, mark]) => before.get(path) !== mark).map(([path]) => path);
  for (const path of before.keys()) if (!after.has(path)) changed.push(path);
  return changed.sort();
}

/** Uruchamia proces polecenia i przetwarza jego wyjście wiersz po wierszu. */
async function runProcess(launch: Launch, context: ToolContext): Promise<Finished> {
  const { request, settings } = launch;
  let meta: SessionMeta | null = null;
  const collector = new Collector({
    budget: Math.max(request.limit, 200),
    dedupe: request.dedupe,
    filter: request.filter,
    filterContext: request.filterContext,
    errorContext: settings.errorContext,
    summary: request.summary,
    progress: request.progress,
    now: () => context.clock.monotonicNow(),
    onProgress: (note) => context.emit(request.label === "" ? note : request.label + ": " + note),
  });
  const accept = (stream: "stdout" | "stderr", line: string): void => collector.accept(request.mergeStderr ? "stdout" : stream, line);
  const hosted = persistentRun(launch, context, accept);
  let outcome: SpawnOutcome;
  let cwdBefore = launch.baseCwd;
  if (hosted !== null) {
    const result = await hosted;
    ({ outcome, meta } = result);
    cwdBefore = result.cwdBefore ?? cwdBefore;
  } else {
    if (launch.dialect === "powershell" && (launch.keep || request.restart)) invalidatePersistent(launch.stateDir, "stan sesji zapisuje osobny proces");
    const spawn = buildSpawn(launch, context);
    spawn.onLine = (stream, line) => {
      const parsed = parseMeta(line);
      if (parsed.meta !== null) meta = parsed.meta;
      if (parsed.text !== null) accept(stream, parsed.text);
    };
    spawn.lingering = true;
    outcome = await context.spawn(spawn);
  }
  collector.finish();
  const errors = (meta as SessionMeta | null)?.errors ?? 0;
  return { outcome, collector, meta, failed: outcome.exitCode !== 0 || outcome.timedOut || errors > 0, cwdBefore };
}

const EXIT_WORD = /\bexit\b/i;

/**
 * Funkcja dotyczy: polecenie PowerShell w trwałym procesie sesji. Osobny proces z migawki stanu obsługuje polecenia ze standardowym
 * wejściem, limitem zasobów albo priorytetem oraz polecenie jednorazowe ze słowem `exit` (kod wyjścia z procesu).
 */
function persistentRun(launch: Launch, context: ToolContext, onLine: PersistentCommand["onLine"]): ReturnType<typeof runPersistent> {
  const { request, settings } = launch;
  const limited = request.stdin !== undefined || request.memMb > 0 || request.cpuS > 0 || request.nice > 0;
  if (launch.dialect !== "powershell" || !settings.powershellPersistent || limited || (!launch.keep && EXIT_WORD.test(request.command))) return null;
  const program = [settings.bashProgram, "--noprofile", "--norc", "-c", DESCRIPTOR_PRELUDE, "bash", settings.powershellProgram, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
  const command: PersistentCommand = {
    stateDir: launch.stateDir,
    sessionName: request.sessionName,
    command: request.command,
    keep: launch.keep,
    cwd: launch.onceCwd,
    env: request.env,
    onError: request.onError,
    merge: request.mergeStderr,
    timeoutMs: request.timeoutMs,
    baseCwd: launch.baseCwd,
    program,
    processEnv: { ...QUIET_ENVIRONMENT, ...launch.workspaceEnv },
    idleMs: settings.powershellIdleS * 1000,
    isolate: launch.isolate,
    onLine,
  };
  return runPersistent(command, request.restart, context);
}

/** Katalog polecenia po strażnicy ścieżek: katalog jednorazowy zawsze, katalog sesji, gdy pochodzi z jej stanu. */
function guardedCwd(launch: Launch, context: ToolContext): string {
  if (launch.onceCwd !== "") return context.guard.check("cwd", launch.onceCwd);
  return launch.baseCwd === context.cwd ? launch.baseCwd : context.guard.check("cwd", launch.baseCwd);
}

const DELIVERY = { exit: "all", error: "error", none: "none" } as const;

const available = new Set<string>();

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Odrzuca polecenie PowerShell, gdy na hoście sesji nie ma programu pwsh (ścieżka albo nazwa w katalogach PATH). */
function requirePowershell(program: string, context: ToolContext): void {
  const path = context.env["PATH"] ?? process.env["PATH"] ?? "";
  const key = program + "\n" + path;
  if (available.has(key)) return;
  const candidates = program.includes("/") ? [program] : path.split(":").filter((directory) => directory !== "").map((directory) => join(directory, program));
  if (!candidates.some(isExecutable)) throw new ToolError("unavailable", "Brak programu " + program + " na hoście sesji.", "Polecenia PowerShell w maszynie Windows wykonuje VmWindowsExec.");
  available.add(key);
}

function baseDirectory(dialect: Dialect, request: TerminalRequest, context: ToolContext, own: string): string {
  if (own !== "" && !request.restart) return own;
  const bash = dialect === "powershell" ? sessionCwd(context.session, "bash", request.sessionName) : "";
  return bash !== "" ? bash : context.cwd;
}

/** Czy polecenia wykonują się na celu zdalnym: transport sesji nie jest hostem lokalnym. */
function isRemote(context: ToolContext): boolean {
  return context.transport.kind !== "local";
}

/** Przestrzeń robocza sesji z interfejsu `workspace` integratora; bez niego terminal nie zna aliasów korzeni. */
interface TerminalWorkspace {
  resolve(address: string, base?: string): { path: string };
  check(op: "write", address: string, base?: string): string;
  roots?(): { alias: string; path: string; mode: string }[];
  environment(): Record<string, string>;
}

function workspaceOf(context: ToolContext): TerminalWorkspace | null {
  try {
    return context.service<TerminalWorkspace>("workspace");
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

/** Katalog jednorazowy: adres `alias:ścieżka` rozwiązuje przestrzeń robocza, pozostałe ścieżki katalog sesji terminala. */
function onceDirectory(cwd: string | null, baseCwd: string, workspace: TerminalWorkspace | null, remote = false): string {
  if (cwd === null) return "";
  if (remote) return posix.isAbsolute(cwd) ? posix.resolve(cwd) : posix.resolve(baseCwd, cwd);
  if (workspace !== null && cwd.includes(":")) return workspace.resolve(cwd, baseCwd).path;
  return isAbsolute(cwd) ? resolve(cwd) : resolve(baseCwd, cwd);
}

/** Rozstrzyga izolację polecenia według ustawienia Operatora i samosprawdzenia rdzenia; `on` bez działającej izolacji odrzuca polecenie. */
async function isolationOf(settings: TerminalSettings, context: ToolContext): Promise<boolean> {
  if (settings.isolation === "off" || isRemote(context)) return false;
  const status = await context.isolation();
  if (status.state === "available") return true;
  if (settings.isolation === "on") throw new ToolError("isolation_unavailable", "Izolacja poleceń terminala jest wymagana, a niedostępna: " + status.reason + ".", "Wymaganie znosi Operator ustawieniem DANACO_TOOLS_TERMINAL_ISOLATION=auto.");
  return false;
}

function prepareLaunch(dialect: Dialect, request: TerminalRequest, settings: TerminalSettings, context: ToolContext, isolate = false): Launch {
  const remote = isRemote(context);
  const key = sessionKey(request.sessionName, context);
  const relative = stateDirectory(dialect, key);
  context.session.area("terminal");
  const savedCwd = sessionCwd(context.session, dialect, key, remote);
  const baseCwd = baseDirectory(dialect, request, context, savedCwd);
  const workspace = remote ? null : workspaceOf(context);
  const onceCwd = onceDirectory(request.cwd, baseCwd, workspace, remote);
  const keep = request.cwd === null && Object.keys(request.env).length === 0;
  return { dialect, request, settings, stateDir: context.session.path(relative), key, baseCwd, savedCwd, onceCwd, keep, isolate, remote, workspace, workspaceEnv: workspace?.environment() ?? {} };
}

/** Klucz stanu sesji terminala: nazwa sesji, a dla celu zdalnego także cel, aby katalog roboczy jednego celu nie trafił do drugiego. */
function sessionKey(name: string, context: ToolContext): string {
  if (!isRemote(context)) return name;
  return name + "@" + describeTransport(context.transport).replace(/[^A-Za-z0-9.@_-]/g, "_");
}

/** Przejmuje sesję terminala: zapisuje identyfikator zadania uprawnionego do zapisu stanu i czyści stan przy `restart`. */
function claimSession(launch: Launch, context: ToolContext): void {
  const relative = stateDirectory(launch.dialect, launch.key);
  if (launch.keep || launch.request.restart) context.session.write(relative + "/turn", context.call.id);
  if (!launch.request.restart) return;
  context.session.write(relative + "/" + (launch.dialect === "bash" ? "state" : "state.clixml"), "");
  context.session.write(relative + "/cwd", "");
}

/** Katalogi robocze wyznacza wyłącznie środowisko sesji: wartość `TMPDIR` z parametru `env` wywołania ich nie zmienia. */
function scratchRoots(context: ToolContext): string[] {
  if (isRemote(context)) return ["/tmp", "/var/tmp"];
  const configured = context.env["DANACO_TOOLS_TERMINAL_SCRATCH_PATHS"];
  const roots = configured === undefined ? [context.env["TMPDIR"] ?? "", "/tmp", "/var/tmp"] : configured.split(":");
  return roots.filter((root) => root !== "" && isAbsolute(root)).map((root) => resolve(root));
}

/** Zatwierdza migawkę stanu bash zapisaną przez kod prowadzący, o ile sesji nie przejęło późniejsze polecenie. */
function commitState(launch: Launch, done: Finished, turn: Turn, context: ToolContext): void {
  const meta = done.meta;
  if (launch.dialect !== "bash" || meta === null || meta.saved !== 1) return;
  if (!turn.latest()) {
    meta.saved = 2;
    return;
  }
  const relative = stateDirectory("bash", launch.key);
  if (launch.remote) {
    // Cel zdalny przenosi między poleceniami wyłącznie katalog roboczy; migawki zmiennych nie ma.
    if (meta.cwd !== launch.savedCwd || launch.request.restart) context.session.write(relative + "/cwd", meta.cwd);
    return;
  }
  const snapshot = readFileSync(join(launch.stateDir, "state.new"), "utf8");
  context.session.write(relative + "/state", compactState(snapshot, context.env, QUIET_ENVIRONMENT));
  if (meta.cwd !== launch.savedCwd || launch.request.restart) context.session.write(relative + "/cwd", meta.cwd);
}

interface Watch {
  observation: Observation | null;
  before: Map<string, string> | null;
}

async function finishWatch(watch: Watch, launch: Launch, context: ToolContext): Promise<Pick<Extras, "operation" | "unobserved" | "changed">> {
  const record = watch.observation?.finish() ?? null;
  const cwd = launch.onceCwd === "" ? launch.baseCwd : launch.onceCwd;
  const changed = launch.request.changedFiles ? changedBetween(watch.before, await gitState(context, cwd)) : null;
  return { operation: record?.id ?? null, unobserved: watch.observation?.incomplete.length ?? 0, changed };
}

/** Funkcja dotyczy: wspólny przebieg narzędzi Bash i PowerShell: strażnica, zgoda, kolejka sesji, proces, wynik. */
async function executeCommand(dialect: Dialect, input: Input, context: ToolContext): Promise<ToolResult> {
  const settings = readTerminalSettings(context.env);
  const request = parseRequest(input, context, settings);
  if (dialect === "powershell" && isRemote(context)) throw new ToolError("unsupported_remote", "Polecenia PowerShell nie są wykonywane na celu zdalnym SSH.", "Na celu zdalnym działa narzędzie Bash.");
  if (dialect === "powershell") requirePowershell(settings.powershellProgram, context);
  const launch = prepareLaunch(dialect, request, settings, context, await isolationOf(settings, context));
  const cwd = guardedCwd(launch, context);
  const verdict = guardCommand({ command: request.command, dialect, hasStdin: request.stdin !== undefined, ...(request.stdin === undefined ? {} : { stdin: request.stdin }), cwd, env: { ...context.env, ...launch.workspaceEnv, ...request.env }, scratch: scratchRoots(context), sessionDir: context.session.dir, paths: context.guard, workspace: launch.workspace, ...(dialect === "bash" ? { carried: readCarried(launch.stateDir) } : {}) });
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "exec", input, target: request.command });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na uruchomienie polecenia" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  const turn = await takeTurn(launch.stateDir, context.call.id, context.clock, context.signal, settings.sessionPatienceMs);
  try {
    if (context.signal.aborted) throw new ToolError("stopped", "Zadanie zatrzymano przed uruchomieniem polecenia.");
    context.delivery(DELIVERY[request.notify]);
    if (request.timerIntervalMs !== undefined) context.timer({ intervalMs: request.timerIntervalMs });
    await settlePersistent(launch.stateDir);
    claimSession(launch, context);
    if (request.label !== "") context.emit(request.label);
    const watch: Watch = {
      observation: verdict.observe.length > 0 && !launch.remote ? openSafety(context).changes.observe(verdict.observe, { tool: context.call.tool, summary: request.command.slice(0, 200) }) : null,
      before: request.changedFiles ? await gitState(context, cwd) : null,
    };
    const done = await runProcess(launch, context);
    commitState(launch, done, turn, context);
    const watched = await finishWatch(watch, launch, context);
    return buildResult(done, { launch, overtook: turn.overtook, ...watched });
  } finally {
    turn.release();
  }
}

export { executeCommand, isQuietCommand, changedBetween };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
