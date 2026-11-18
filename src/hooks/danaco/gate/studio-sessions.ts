// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólny bram studia projektowego i przeglądu wzorców. Odpowiada za konfigurację studia,
// odczyt sesji sandbox konta z klienta `danaco-vm` w granicach jednego budżetu czasu, wywołania
// strefy `design-studio` w poleceniu powłoki oraz rozpoznanie projektu aplikacji. Port
// `studio_sessions.py`.

import { statSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { parsePythonJson } from "../work-mode/python-value.ts";
import { invocations } from "./programs-hook.ts";
import {
  PyValueError,
  absolutePath,
  codePointSlice,
  dirName,
  hashKey,
  isDict,
  joinPaths,
  loadJson,
  pyEquals,
  pyGet,
  pyIter,
  pyStr,
  pyTruthy,
} from "./python.ts";

// --- Zmienne i stałe ---
/** Grupa zmiennych VM: ścieżka klienta maszyn wirtualnych (`DANACO_VM_CLIENT`). */
const VM = defineGroup("VM", {
  CLIENT: { kind: "string", fallback: "/usr/local/bin/danaco-vm" },
});

/** Grupa zmiennych STUDIO: budżet czasu klienta w sekundach i dodatkowe korzenie projektów. */
const STUDIO = defineGroup("STUDIO", {
  BUDGET_S: { kind: "optional" },
  ROOTS: { kind: "optional" },
});

/** Najdłuższy czas jednego wywołania klienta w sekundach. */
const CLIENT_COMMAND_TIME_S = 8;

/** Domyślny budżet czasu wszystkich wywołań klienta w sekundach. */
const DEFAULT_BUDGET_S = 15.0;

/** Nazwy programu klienta maszyn. */
const CLIENT_NAMES = ["danaco-vm"];

/** Nazwa programu klienta maszyn. */
const CLIENT_NAME = "danaco-vm";

/** Strefa studia projektowego. */
const STUDIO_VM_POOL = "design-studio";

/** Operacja stanu strefy. */
const STATE_OPERATION = "status";

/** Dawne nazwy operacji sprowadzane do bieżących. */
const LEGACY_OPERATIONS: Readonly<Record<string, string>> = { stan: "status", pobierz: "download" };

/** Plik konfiguracji studia w katalogu modułu. */
const STUDIO_CONFIGURATION_FILE = join(import.meta.dir, "required-studio.json");

// --- Zależności i budżet czasu ---
/** Wynik wywołania klienta: kod wyjścia i treść wyjść jak subprocess.CompletedProcess. */
interface ClientResult {
  returncode: number;
  stdout: string;
  stderr: string;
}

/**
 * Wywołanie programu z limitem czasu w sekundach; null przy błędzie systemu albo przekroczeniu
 * czasu.
 */
type ClientRunner = (command: string[], timeoutS: number) => ClientResult | null;

/**
 * Zależności modułu studia: środowisko, konto, katalogi, zegar monotoniczny i wywołanie klienta.
 */
interface StudioDeps {
  env: EnvSource;
  account: () => string;
  temporaryDirectory: string | undefined;
  sessionDirectory: string | undefined;
  workingDirectory: string;
  monotonic: () => number;
  runner: ClientRunner;
}

/** Zegar budżetu czasu wywołań klienta w jednym uruchomieniu hooka. */
class StudioBudget {
  #start: number;
  readonly #deps: StudioDeps;
  readonly #budget: number;

  /** Tworzy zegar z budżetem z `DANACO_STUDIO_BUDGET_S` (domyślnie 15 s). */
  constructor(deps: StudioDeps) {
    this.#deps = deps;
    this.#budget = budgetSeconds(readGroup(STUDIO, deps.env).BUDGET_S);
    this.#start = deps.monotonic();
  }

  /** Rozpoczyna nowy budżet czasu. */
  reset(): void {
    this.#start = this.#deps.monotonic();
  }

  /** Czas pozostały z budżetu w sekundach. */
  remaining(): number {
    return Math.max(0.0, this.#budget - (this.#deps.monotonic() - this.#start));
  }
}

/** Budżet czasu z tekstu zmiennej jak float() Pythona; błędna wartość daje ValueError. */
function budgetSeconds(value: string | undefined): number {
  if (!value) return DEFAULT_BUDGET_S;
  const text = value.trim().replaceAll("_", "").toLowerCase();
  if (["inf", "+inf", "infinity", "+infinity"].includes(text)) return Number.POSITIVE_INFINITY;
  if (["-inf", "-infinity"].includes(text)) return Number.NEGATIVE_INFINITY;
  if (["nan", "+nan", "-nan"].includes(text)) return Number.NaN;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(text)) {
    throw new PyValueError(`could not convert string to float: '${value}'`);
  }
  return Number(text);
}

/** Domyślne wywołanie klienta przez Bun.spawnSync z limitem czasu. */
function spawnClient(command: string[], timeoutS: number): ClientResult | null {
  try {
    const result = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe", timeout: Math.ceil(timeoutS * 1000) });
    if (result.exitedDueToTimeout) return null;
    return {
      returncode: result.exitCode ?? -1,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    };
  } catch {
    return null;
  }
}

// --- Konfiguracja i klient ---
/** Konfiguracja studia z pliku `required-studio.json` modułu. */
function studioConfiguration(): Record<string, unknown> {
  return loadJson(STUDIO_CONFIGURATION_FILE) as Record<string, unknown>;
}

/**
 * Wywołanie klienta w granicach budżetu czasu; null, gdy budżet się wyczerpał albo klient zawiódł.
 */
function runClient(deps: StudioDeps, budget: StudioBudget, args: string[], timeoutS = CLIENT_COMMAND_TIME_S): ClientResult | null {
  const available = Math.min(timeoutS, budget.remaining());
  if (!(available > 0)) return null;
  return deps.runner([readGroup(VM, deps.env).CLIENT, ...args], available);
}

/** Pierwszy obiekt JSON w wyjściu klienta jak JSONDecoder().raw_decode; null, gdy go brak. */
function jsonFromResult(text: string): unknown {
  const start = text.indexOf("{");
  if (start < 0) return null;
  const rest = text.slice(start);
  try {
    return parsePythonJson(rest);
  } catch (error) {
    const extra = error instanceof Error ? /^Extra data: char (\d+)$/.exec(error.message) : null;
    if (extra === null) return null;
    try {
      return parsePythonJson(rest.slice(0, Number(extra[1])));
    } catch {
      return null;
    }
  }
}

/**
 * Pierwsze 8 znaków identyfikatora sesji, gdy są literami i cyframi ASCII; w pozostałych
 * przypadkach pusty.
 */
function taskPrefix(sessionId: unknown): string {
  const prefix = codePointSlice(pyStr(pyTruthy(sessionId) ? sessionId : ""), 0, 8);
  return /^[A-Za-z0-9]{8}$/.test(prefix) ? prefix : "";
}

/** Czy zadanie sandbox należy do sesji: `<przedrostek>` albo `<przedrostek>-<nazwa>`. */
function sessionTask(task: string, sessionId: unknown): boolean {
  const prefix = taskPrefix(sessionId);
  return Boolean(prefix) && (task === prefix || task.startsWith(prefix + "-"));
}

/** Sesje sandbox studia bieżącego konta; null, gdy nie da się ich ustalić. */
function accountSessions(
  deps: StudioDeps,
  budget: StudioBudget,
  timeoutS = CLIENT_COMMAND_TIME_S,
  sessionId: unknown = "",
): Record<string, unknown>[] | null {
  if (pyTruthy(sessionId) && !taskPrefix(sessionId)) return null;
  const result = runClient(deps, budget, [STUDIO_VM_POOL, STATE_OPERATION], timeoutS);
  if (result === null || result.returncode !== 0) return null;
  const zones = jsonFromResult(result.stdout);
  if (!isDict(zones)) return null;
  const account = deps.account();
  let sessions: Record<string, unknown>[] = [];
  for (const zone of Object.values(zones)) {
    if (!isDict(zone)) continue;
    const list = pyGet(zone, "sesje");
    for (const session of pyIter(pyTruthy(list) ? list : [])) {
      if (isDict(session) && pyEquals(pyGet(session, "konto"), account)) sessions.push(session);
    }
  }
  if (pyTruthy(sessionId)) {
    sessions = sessions.filter((session) => {
      const task = pyGet(session, "zadanie");
      return sessionTask(pyStr(pyTruthy(task) ? task : ""), sessionId);
    });
  }
  return sessions;
}

// --- Wywołania strefy studia ---
/**
 * Wartość opcji: słowo po nazwie opcji (pierwsze wystąpienie przed ostatnim słowem) albo pusty
 * napis.
 */
function optionValue(args: string[], name: string): string {
  return args.slice(0, -1).includes(name) ? (args[args.indexOf(name) + 1] as string) : "";
}

/** Wywołanie strefy studia w poleceniu powłoki. */
interface StudioInvocation {
  program: string;
  strefa: string;
  operacja: string;
  zadanie: string;
  profil: string;
  argumenty: string[];
}

/** Wywołania `danaco-vm [--zadanie Z] design-studio[-rodzaj] OPERACJA …` w poleceniu powłoki. */
function studioInvocations(text: string, configuration: Record<string, unknown>): StudioInvocation[] {
  const shared = [configuration["strefa_wspolna"] as string];
  const result: StudioInvocation[] = [];
  for (const [name, args] of invocations(text)) {
    if (!CLIENT_NAMES.includes(name)) continue;
    let index = 0;
    let task = "";
    while (index < args.length && (args[index] as string).startsWith("-")) {
      if (args[index] === "--zadanie" && index + 1 < args.length) {
        task = args[index + 1] as string;
        index += 2;
      } else index++;
    }
    const zone = index < args.length ? (args[index] as string) : "";
    const operation = index + 1 < args.length ? (args[index + 1] as string) : "";
    if (shared.some((pool) => zone === pool || zone.startsWith(pool + "-"))) {
      const rest = args.slice(index + 2);
      result.push({
        program: name,
        strefa: zone,
        operacja: Object.hasOwn(LEGACY_OPERATIONS, operation) ? (LEGACY_OPERATIONS[operation] as string) : operation,
        zadanie: task,
        profil: optionValue(rest, "--profil"),
        argumenty: rest,
      });
    }
  }
  return result;
}

// --- Katalogi robocze i projekty aplikacji ---
/** Napis bez końcowych ukośników jak str.rstrip("/"). */
function withoutTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

/**
 * Czy ścieżka leży w katalogu roboczym stron: TMPDIR, katalog sesji albo katalog z konfiguracji.
 */
function inWorkingDirectory(deps: StudioDeps, path: string, configuration: Record<string, unknown>): boolean {
  const prefixes = [
    deps.temporaryDirectory ?? "",
    deps.sessionDirectory ?? "",
    ...(configuration["katalogi_robocze_stron"] as string[]),
  ];
  const full = absolutePath(path, deps.workingDirectory);
  return prefixes.some((prefix) => Boolean(prefix)
    && (full === withoutTrailingSlashes(prefix) || full.startsWith(withoutTrailingSlashes(prefix) + "/")));
}

/** Katalogi, powyżej których nie szuka się znacznika projektu: TMPDIR i `DANACO_STUDIO_ROOTS`. */
function additionalRoots(deps: StudioDeps): string[] {
  const fromVariable = (readGroup(STUDIO, deps.env).ROOTS ?? "").split(":");
  return [deps.temporaryDirectory ?? "", ...fromVariable].filter((path) => path).map(withoutTrailingSlashes);
}

/** Sprawdza istnienie ścieżki jak os.path.exists (dowiązanie zerwane nie istnieje). */
function pathExists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Czy plik leży w projekcie aplikacji: znacznik projektu w jednym z 12 katalogów nadrzędnych. */
function inApplicationProject(deps: StudioDeps, path: string, configuration: Record<string, unknown>): boolean {
  let directory = dirName(absolutePath(path, deps.workingDirectory));
  const skipped = new Set([...(configuration["korzenie_bez_znacznika"] as string[]), ...additionalRoots(deps)]
    .map((item) => hashKey(item)));
  for (let step = 0; step < 12; step++) {
    if (skipped.has(hashKey(directory)) || directory === dirName(directory)) return false;
    const markers = configuration["znaczniki_projektu_aplikacji"] as string[];
    if (markers.some((marker) => pathExists(joinPaths(directory, marker)))) return true;
    directory = dirName(directory);
  }
  return false;
}

export {
  VM,
  STUDIO,
  CLIENT_COMMAND_TIME_S,
  CLIENT_NAMES,
  CLIENT_NAME,
  STUDIO_VM_POOL,
  StudioBudget,
  spawnClient,
  studioConfiguration,
  runClient,
  jsonFromResult,
  taskPrefix,
  sessionTask,
  accountSessions,
  optionValue,
  studioInvocations,
  inWorkingDirectory,
  additionalRoots,
  inApplicationProject,
};
export type { ClientResult, ClientRunner, StudioDeps, StudioInvocation };
