// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { statSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { hostRoots } from "../host-slots.ts";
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
  loadJsonResource,
  pyEquals,
  pyGet,
  pyIter,
  pyStr,
  pyTruthy,
} from "./python.ts";

/** Stała dotyczy: grupa zmiennych VM: ścieżka klienta maszyn wirtualnych (`DANACO_VM_CLIENT`). */
const VM = defineGroup("VM", {
  CLIENT: { kind: "string", fallback: "/usr/local/bin/danaco-vm" },
});

/** Stała dotyczy: grupa zmiennych STUDIO: budżet czasu klienta w sekundach i dodatkowe korzenie projektów. */
const STUDIO = defineGroup("STUDIO", {
  BUDGET_S: { kind: "optional" },
  ROOTS: { kind: "optional" },
});

/** Stała dotyczy: najdłuższy czas jednego wywołania klienta w sekundach. */
const CLIENT_COMMAND_TIME_S = 8;

/** Stała dotyczy: domyślny budżet czasu wszystkich wywołań klienta w sekundach. */
const DEFAULT_BUDGET_S = 15.0;

/** Stała dotyczy: nazwy programu klienta maszyn. */
const CLIENT_NAMES = ["danaco-vm"];

/** Stała dotyczy: nazwa programu klienta maszyn. */
const CLIENT_NAME = "danaco-vm";

/** Stała dotyczy: strefa studia projektowego. */
const STUDIO_VM_POOL = "design-studio";

/** Stała dotyczy: operacja stanu strefy. */
const STATE_OPERATION = "status";

/** Stała dotyczy: polskie nazwy operacji klienta sprowadzane do nazw używanych w poleceniach klienta. */
const LEGACY_OPERATIONS: Readonly<Record<string, string>> = { stan: "status", pobierz: "download" };

/** Stała dotyczy: plik konfiguracji studia w katalogu modułu. */
const STUDIO_CONFIGURATION_RESOURCE = "hooks/danaco/gate/required-studio.json";

interface ClientResult {
  returncode: number;
  stdout: string;
  stderr: string;
}

/**
 * Typ dotyczy: wywołanie programu z limitem czasu w sekundach; null przy błędzie systemu albo przekroczeniu
 * czasu.
 */
type ClientRunner = (command: string[], timeoutS: number) => ClientResult | null;

interface StudioDeps {
  env: EnvSource;
  account: () => string;
  temporaryDirectory: string | undefined;
  sessionDirectory: string | undefined;
  workingDirectory: string;
  monotonic: () => number;
  runner: ClientRunner;
}

/** Klasa dotyczy: zegar budżetu czasu wywołań klienta w jednym uruchomieniu hooka. */
class StudioBudget {
  #start: number;
  readonly #deps: StudioDeps;
  readonly #budget: number;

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

/** Funkcja dotyczy: domyślne wywołanie klienta przez Bun.spawnSync z limitem czasu. */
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

/** Funkcja dotyczy: konfiguracja studia z pliku `required-studio.json` modułu. */
function studioConfiguration(): Record<string, unknown> {
  return loadJsonResource(STUDIO_CONFIGURATION_RESOURCE) as Record<string, unknown>;
}

/**
 * Wywołanie klienta w granicach budżetu czasu; null, gdy budżet się wyczerpał albo klient
 * zawiódł.
 */
function runClient(deps: StudioDeps, budget: StudioBudget, args: string[], timeoutS = CLIENT_COMMAND_TIME_S): ClientResult | null {
  const available = Math.min(timeoutS, budget.remaining());
  if (!(available > 0)) return null;
  return deps.runner([readGroup(VM, deps.env).CLIENT, ...args], available);
}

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

/**
 * Wartość opcji: słowo po nazwie opcji (pierwsze wystąpienie przed ostatnim słowem) albo pusty
 * napis.
 */
function optionValue(args: string[], name: string): string {
  return args.slice(0, -1).includes(name) ? (args[args.indexOf(name) + 1] as string) : "";
}

/** Typ dotyczy: wywołanie strefy studia w poleceniu powłoki. */
interface StudioInvocation {
  program: string;
  strefa: string;
  operacja: string;
  zadanie: string;
  profil: string;
  argumenty: string[];
}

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

/** Funkcja dotyczy: napis bez końcowych ukośników jak str.rstrip("/"). */
function withoutTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, "");
}

/**
 * Ścieżki względne z konfiguracji złożone z korzeniami danych serwerów ustawionymi w slotach
 * `DANACO_HOST_*_ROOT`; pusty wpis oznacza sam korzeń. Bez slotów (profil samodzielny) wynik jest pusty.
 */
function serverPaths(deps: StudioDeps, relative: readonly string[] | undefined): string[] {
  const roots = hostRoots(deps.env);
  return roots.flatMap((root) => (relative ?? []).map((item) => (item === "" ? root : `${root}/${item}`)));
}

/**
 * Czy ścieżka leży w katalogu roboczym stron: TMPDIR, katalog sesji albo katalog z konfiguracji.
 */
function inWorkingDirectory(deps: StudioDeps, path: string, configuration: Record<string, unknown>): boolean {
  const prefixes = [
    deps.temporaryDirectory ?? "",
    deps.sessionDirectory ?? "",
    ...(configuration["katalogi_robocze_stron"] as string[]),
    ...serverPaths(deps, configuration["katalogi_robocze_stron_serwera"] as string[] | undefined),
  ];
  const full = absolutePath(path, deps.workingDirectory);
  return prefixes.some((prefix) => Boolean(prefix)
    && (full === withoutTrailingSlashes(prefix) || full.startsWith(withoutTrailingSlashes(prefix) + "/")));
}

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

function inApplicationProject(deps: StudioDeps, path: string, configuration: Record<string, unknown>): boolean {
  let directory = dirName(absolutePath(path, deps.workingDirectory));
  const serverRoots = serverPaths(deps, configuration["korzenie_serwera_bez_znacznika"] as string[] | undefined);
  const skipped = new Set([...(configuration["korzenie_bez_znacznika"] as string[]), ...serverRoots, ...additionalRoots(deps)]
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
