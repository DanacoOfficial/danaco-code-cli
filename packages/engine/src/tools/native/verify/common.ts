// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/common.ts
// Responsibility:   Moduł common.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — wspólne narzędzia programu.
 *
 * Moduł gromadzi elementy współdzielone przez narzędzia programu weryfikacyjnego: odczyt polityki
 * jakości ze zmiennych konfiguracyjnych, trwały zapis i odczyt rekordów sesji, rozwiązywanie i
 * kontrolę katalogu projektu, kontrolę wierszy poleceń dowodowych pod kątem działań niszczących,
 * lokalizację programów wykonywalnych oraz pomocnicze funkcje formatowania wyniku i dopasowania
 * wzorców ścieżek. Moduł nie definiuje samodzielnych narzędzi.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi
 * oraz moduł kontroli bezpieczeństwa poleceń.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { ToolError, rejectWaitingCommand, reviewByTerminal } from "../core/index.ts";
import type { EnvSource, JsonSchemaProperty, SideEffects, SpawnOutcome, ToolContext } from "../core/index.ts";

const AREA = "verify";
/** Pula równoległości zadań programu: długie przebiegi testów nie zajmują limitu wspólnego pozostałych narzędzi. */
const POOL = "verify";
const PREFIX = "DANACO_CODE_CLI_TOOLS_VERIFY_";
const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;

/** Typ dotyczy: poziom wagi podatności zależności, od informacyjnego do krytycznego. */
type VulnerabilityLevel = (typeof SEVERITIES)[number];

/** Progi polityki Operatora; agent może je wyłącznie zaostrzyć parametrem wywołania. */
interface VerifyPolicy {
  coverageMin: number;
  coverageCriticalMin: number;
  regressionMax: number;
  criticalPaths: string[];
  vulnerabilityLevel: VulnerabilityLevel;
  gateStrict: boolean;
  complexityMax: number;
  duplicationMinLines: number;
  duplicationMaxPercent: number;
  analyzeFailOn: "error" | "warning";
  testTimeoutS: number;
  commandTimeoutS: number;
  manifestMaxFiles: number;
}

function numberSetting(env: EnvSource, name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = env[PREFIX + name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= minimum && value <= maximum ? value : fallback;
}

function choiceSetting<T extends string>(env: EnvSource, name: string, allowed: readonly T[], fallback: T): T {
  const raw = (env[PREFIX + name] ?? "").trim().toLowerCase();
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** Czyta ustawienia programu ze zmiennych `DANACO_TOOLS_VERIFY_*`. */
function readPolicy(env: EnvSource): VerifyPolicy {
  return {
    coverageMin: numberSetting(env, "COVERAGE_MIN", 80, 0, 100),
    coverageCriticalMin: numberSetting(env, "COVERAGE_CRITICAL_MIN", 90, 0, 100),
    regressionMax: numberSetting(env, "COVERAGE_REGRESSION_MAX", 2, 0, 100),
    criticalPaths: (env[PREFIX + "CRITICAL_PATHS"] ?? "").split(":").map((item) => item.trim()).filter((item) => item !== ""),
    vulnerabilityLevel: choiceSetting(env, "VULNERABILITY_LEVEL", SEVERITIES, "high"),
    gateStrict: (env[PREFIX + "GATE_STRICT"] ?? "1") !== "0",
    complexityMax: numberSetting(env, "COMPLEXITY_MAX", 15, 1, 1000),
    duplicationMinLines: numberSetting(env, "DUPLICATION_MIN_LINES", 8, 3, 1000),
    duplicationMaxPercent: numberSetting(env, "DUPLICATION_MAX_PERCENT", 5, 0, 100),
    analyzeFailOn: choiceSetting(env, "ANALYZE_FAIL_ON", ["error", "warning"] as const, "error"),
    testTimeoutS: numberSetting(env, "TEST_TIMEOUT_S", 1800, 1, 86_400),
    commandTimeoutS: numberSetting(env, "COMMAND_TIMEOUT_S", 600, 1, 86_400),
    manifestMaxFiles: numberSetting(env, "MANIFEST_MAX_FILES", 20_000, 0, 1_000_000),
  };
}

/** Funkcja dotyczy: identyfikator rekordu pochodny od numeru zadania w tle, więc unikalny bez blokad. */
function recordId(prefix: string, context: ToolContext): string {
  return prefix + "-" + context.call.id.replace(/^\D+/, "");
}

/** Zwraca część liczbową identyfikatora rekordu, służącą do porządkowania rekordów malejąco. */
function recordNumber(id: string): number {
  return Number(id.replace(/^\D+/, ""));
}

/** Zapisuje rekord sesji w formacie JSON w obszarze programu i zwraca ścieżkę zapisanego pliku. */
function saveRecord(context: ToolContext, kind: string, id: string, record: unknown): string {
  return context.session.write(AREA + "/" + kind + "/" + id + ".json", JSON.stringify(record));
}

/** Czyta i parsuje plik JSON; zwraca wartość null, gdy plik nie istnieje albo jego treść jest niepoprawna. */
function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

function loadRecord<T>(context: ToolContext, kind: string, id: string): T | null {
  if (!/^[a-z]+-[0-9]+(\.[0-9]+)?$/.test(id)) throw new ToolError("invalid_argument", "Niepoprawny identyfikator: " + id);
  return readJson<T>(context.session.path(AREA, kind, id + ".json"));
}

/** Funkcja dotyczy: rekordy danego rodzaju od najnowszego. */
function listRecords<T>(context: ToolContext, kind: string): T[] {
  const directory = join(context.session.area(AREA), kind);
  if (!existsSync(directory)) return [];
  const names = readdirSync(directory).filter((name) => /^[a-z]+-[0-9]+(\.[0-9]+)?\.json$/.test(name));
  names.sort((left, right) => recordNumber(right.slice(0, -5)) - recordNumber(left.slice(0, -5)));
  const records: T[] = [];
  for (const name of names) {
    const record = readJson<T>(join(directory, name));
    if (record !== null) records.push(record);
  }
  return records;
}

function requireRecord<T>(context: ToolContext, kind: string, id: string | undefined, label: string): T {
  const record = id === undefined ? (listRecords<T>(context, kind)[0] ?? null) : loadRecord<T>(context, kind, id);
  if (record === null) throw new ToolError("not_found", "Brak rekordu " + label + (id === undefined ? " w tej sesji." : ": " + id + "."));
  return record;
}

/** Funkcja dotyczy: katalog projektu z parametru `path` (domyślnie katalog roboczy), sprawdzony strażnicą. */
function projectDir(context: ToolContext, raw: unknown): string {
  const path = typeof raw === "string" && raw !== "" ? (isAbsolute(raw) ? raw : resolve(context.cwd, raw)) : context.cwd;
  const checked = context.guard.check("read", path, context.cwd);
  if (!existsSync(checked) || !statSync(checked).isDirectory()) throw new ToolError("not_found", "Katalog projektu nie istnieje: " + checked);
  return checked;
}

/** Zwraca z dowolnej wartości tablicę niepustych łańcuchów znakowych; wartość nietablicowa daje tablicę pustą. */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : [];
}

/** Cele testów dla frameworka; wartość zaczynająca się od myślnika zostałaby odczytana jako opcja programu, więc jest odrzucana. */
function targetList(value: unknown): string[] {
  const targets = strings(value);
  const option = targets.find((item) => item.startsWith("-"));
  if (option !== undefined)
    throw new ToolError("invalid_argument", "targets: wartość „" + option + "” zaczyna się od myślnika i zostałaby odczytana jako opcja programu.", "Podaj pliki, katalogi albo pakiety testów; wzorzec nazwy podaje parametr filter.");
  return targets;
}

/** Zwraca wartość wejściową, gdy jest niepustym łańcuchem znakowym, albo wartość undefined w przeciwnym razie. */
function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Zwraca wartość wejściową, gdy jest skończoną liczbą, albo wartość undefined w przeciwnym razie. */
function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const TERMINAL_SEQUENCE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Funkcja dotyczy: pełne wyjście strumienia bez sekwencji sterujących terminala, do analizy przez parsery. */
function plainOutput(outcome: SpawnOutcome, stream: "stdout" | "stderr" = "stdout"): string {
  return fullOutput(outcome, stream).replace(TERMINAL_SEQUENCE, "");
}

/** Funkcja dotyczy: pełne wyjście strumienia: z pamięci, a po przekroczeniu limitu przechwycenia z pliku zadania. */
function fullOutput(outcome: SpawnOutcome, stream: "stdout" | "stderr" = "stdout"): string {
  const captured = stream === "stdout" ? outcome.stdout : outcome.stderr;
  const total = stream === "stdout" ? outcome.stdoutChars : outcome.stderrChars;
  if (total <= captured.length) return captured;
  return readFileSync(stream === "stdout" ? outcome.stdoutPath : outcome.stderrPath, "utf8");
}

/**
 * Żąda zgody na działanie o podanych efektach ubocznych i zgłasza błąd, gdy zgoda nie została udzielona.
 *
 * @param context Kontekst narzędzia udostępniający procedurę rozstrzygania zgód.
 * @param sideEffects Klasa efektów ubocznych żądanego działania.
 * @param input Parametry wywołania przekazywane procedurze rozstrzygania zgód.
 * @param target Opis celu działania prezentowany przy żądaniu zgody.
 * @throws ToolError o kodzie `permission_denied`, gdy zgoda nie została udzielona.
 */
async function requirePermission(context: ToolContext, sideEffects: SideEffects, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: context.call.tool, sideEffects, input, target });
  if (decision.behavior === "allow") return;
  throw new ToolError("permission_denied", "Brak zgody na wykonanie" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

/** Odrzuca wiersz poleceń, który czeka na proces. */
function checkCommandLine(context: ToolContext, command: string, cwd?: string): void {
  rejectWaitingCommand(command, "bash", { env: context.env });
  reviewByTerminal(context, command, cwd);
}

/** Buduje wektor argumentów uruchamiający podany wiersz poleceń przez powłokę. */
function commandLineArgv(command: string): string[] {
  return ["bash", "-c", command];
}

/** Funkcja dotyczy: pierwszy istniejący plik wykonywalny: `node_modules/.bin` projektu, a potem katalogi `PATH`. */
function findProgram(env: EnvSource, name: string, dir?: string): string | null {
  if (dir !== undefined) {
    const local = join(dir, "node_modules", ".bin", name);
    if (existsSync(local)) return local;
  }
  for (const directory of (env["PATH"] ?? "").split(delimiter)) {
    if (directory !== "" && existsSync(join(directory, name))) return name;
  }
  return null;
}

/** Przekształca wzorzec glob na wyrażenie regularne dopasowujące ścieżki pliku z dowolnym prefiksem katalogu. */
function globToRegExp(glob: string): RegExp {
  let pattern = "";
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);
    if (char === "*" && glob.charAt(index + 1) === "*") {
      pattern += ".*";
      index += glob.charAt(index + 2) === "/" ? 2 : 1;
    } else if (char === "*") pattern += "[^/]*";
    else if (char === "?") pattern += "[^/]";
    else pattern += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^(?:.*/)?" + pattern + "(?:/.*)?$");
}

/** Sprawdza, czy podana ścieżka pasuje do któregokolwiek z podanych wzorców glob. */
function matchesAny(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

/** Formatuje czas trwania podany w milisekundach jako wartość w sekundach z sufiksem jednostki. */
function seconds(ms: number): string {
  return ms < 10_000 ? (ms / 1000).toFixed(ms < 1000 ? 2 : 1) + "s" : String(Math.round(ms / 1000)) + "s";
}

/** Formatuje wartość procentową z jedną cyfrą po przecinku i znakiem procentu. */
function percent(value: number): string {
  return value.toFixed(1) + "%";
}

/** Skraca treść wielowierszową do podanej liczby wierszy, zachowując początek. */
function headLines(text: string, count: number, indent = "  "): string {
  const lines = text.split("\n").map((line) => line.trimEnd()).filter((line) => line !== "");
  const kept = lines.slice(0, count).map((line) => indent + line);
  if (lines.length > count) kept.push(indent + "…(+" + String(lines.length - count) + " w.)");
  return kept.join("\n");
}

const PATH_PROPERTY: JsonSchemaProperty = { type: "string", minLength: 1, description: "Katalog projektu; ścieżka względna liczona od katalogu roboczego. Domyślnie katalog roboczy." };

export {
  AREA,
  POOL,
  SEVERITIES,
  PATH_PROPERTY,
  readPolicy,
  recordId,
  recordNumber,
  saveRecord,
  loadRecord,
  listRecords,
  requireRecord,
  readJson,
  projectDir,
  strings,
  targetList,
  optionalString,
  optionalNumber,
  fullOutput,
  plainOutput,
  requirePermission,
  checkCommandLine,
  commandLineArgv,
  findProgram,
  globToRegExp,
  matchesAny,
  seconds,
  percent,
  headLines,
};
export type { VerifyPolicy, VulnerabilityLevel };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
