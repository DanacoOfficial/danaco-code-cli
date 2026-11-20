// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/wait-limits.
//
// Odpowiedzialność: moduł egzekwuje limity czekania na pierwszym planie przed uruchomieniem narzędzi,
// zarówno dla agenta głównego, jak i agentów podrzędnych. Odrzucane są polecenia powłoki bez pracy w
// tle z limitem czasu ponad próg, odczyt wyniku agenta z czasem oczekiwania ponad próg oraz
// polecenie wstrzymania ponad próg. Progi pochodzą z pliku danych oraz zmiennych konfiguracyjnych konta.
//
// Zależności: biblioteka standardowa node:fs, moduł config (grupy zmiennych), moduł python-format
// oraz moduły work-mode python-io, notice, tool-equivalents i python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync } from "node:fs";
import { defineGroup, readGroup, readHead } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonStrip } from "../python-format.ts";
import { decodeUtf8, isOsError } from "./python-io.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { nativeToolName } from "./tool-equivalents.ts";
import { PythonFloat, isPyDict, parsePythonJson, pyNumber, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Głowa grupy zmiennych konta z progami czekania. */
const WAIT_SWITCH = defineGroup("MAIN_AGENT_WAIT_LIMITS_ENABLED", {});

/** Zmienne konta z progami czekania. */
const MAIN_AGENT = defineGroup("MAIN_AGENT", {
  BASH_TIMEOUT_MS: { kind: "optional" },
  RESULT_WAIT_SECONDS: { kind: "optional" },
  SLEEP_MAX_SECONDS: { kind: "optional" },
});

/** Nazwa progu i wartość. */
type Limits = { bash_timeout_ms: number; agent_result_wait_s: number; sleep_s: number };

/** Progi domyślne. */
const DEFAULT: Readonly<Limits> = { bash_timeout_ms: 5000, agent_result_wait_s: 5, sleep_s: 5 };

/** Odmowa złożona ze stałego rozstrzygnięcia odmownego oraz uzasadnienia. */
type WaitDenial = readonly ["deny", string];

/** Port analizy poleceń powłoki udostępniający rozpoznawanie poleceń i czasu wstrzymania. */
interface WaitRules {
  sleepSeconds(args: readonly string[]): number;
  tooLargeToAnalyse(command: string): boolean;
  inBackground(command: string, input: PyDict): boolean;
  commands(command: string): readonly (readonly [readonly string[], unknown, unknown])[];
  name(argv: readonly string[]): string;
}

/** Zależności kontroli: komunikaty, analiza poleceń, środowisko i plik progów. */
interface WaitDeps {
  readonly notice: NoticeDeps;
  readonly rules: WaitRules;
  readonly env: EnvSource;
  readonly limitsFile: string;
}

/** Liczba całkowita z zakresu z napisu zmiennej konta; undefined poza zakresem. */
function integerInRange(value: string | undefined, low: number, high: number): number | undefined {
  const text = pythonStrip(value ?? "");
  if (!/^[0-9]+$/.test(text)) return undefined;
  const number = Number(text);
  return number >= low && number <= high ? number : undefined;
}

/**
 * Odczytuje progi czekania ze zmiennych konfiguracyjnych konta, uwzględniając jedynie wartości
 * ustawione i poprawne.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @returns Częściowy zestaw progów czekania; zestaw pusty, gdy kontrola kont jest wyłączona.
 */
function limitsWaiting(env: EnvSource): Partial<Limits> {
  if (pythonStrip(readHead(WAIT_SWITCH, env) ?? "") !== "1") return {};
  const values = readGroup(MAIN_AGENT, env);
  const result = {
    bash_timeout_ms: integerInRange(values.BASH_TIMEOUT_MS, 1000, 600000),
    agent_result_wait_s: integerInRange(values.RESULT_WAIT_SECONDS, 1, 1800),
    sleep_s: integerInRange(values.SLEEP_MAX_SECONDS, 1, 3600),
  };
  return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined)) as Partial<Limits>;
}

/**
 * Wyznacza progi czekania na podstawie pliku danych, nadpisane progami konfiguracyjnymi konta.
 *
 * @param deps Zależności dostarczające środowisko oraz ścieżkę pliku progów.
 * @param path Ścieżka pliku progów; domyślnie ścieżka z zależności.
 * @returns Zestaw progów czekania; wartości domyślne przy błędzie odczytu pliku.
 */
function waitLimits(deps: Pick<WaitDeps, "env" | "limitsFile">, path: string = deps.limitsFile): Limits {
  const result: Limits = { ...DEFAULT };
  let data: PyValue = {};
  try {
    data = parsePythonJson(decodeUtf8(readFileSync(path)));
  } catch (failure) {
    const name = (failure as Error).name;
    if (!isOsError(failure) && name !== "JSONDecodeError" && name !== "UnicodeDecodeError") throw failure;
  }
  for (const key of Object.keys(DEFAULT) as (keyof Limits)[]) {
    const value = isPyDict(data) && Object.hasOwn(data, key) ? data[key] : null;
    if ((typeof value === "number" || value instanceof PythonFloat) && pyNumber(value) > 0) result[key] = pyNumber(value);
  }
  return { ...result, ...limitsWaiting(deps.env) };
}

/**
 * Rzutuje wartość na liczbę zgodnie z semantyką funkcji `float()`.
 *
 * @param value Wartość wejściowa albo wartość pusta.
 * @returns Liczba będąca wynikiem rzutowania albo wartość null, gdy wartość nie jest liczbą.
 */
function toNumber(value: PyValue | undefined): number | null {
  if (value === null || value === undefined || Array.isArray(value) || isPyDict(value)) return null;
  if (typeof value !== "string") return pyNumber(value);
  const text = pythonStrip(value).toLowerCase();
  if (/^[+-]?(?:inf|infinity)$/.test(text)) return text.startsWith("-") ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  if (/^[+-]?nan$/.test(text)) return Number.NaN;
  const decimal = /^[+-]?(?:[0-9]+(?:_[0-9]+)*(?:\.(?:[0-9]+(?:_[0-9]+)*)?)?|\.[0-9]+(?:_[0-9]+)*)(?:e[+-]?[0-9]+(?:_[0-9]+)*)?$/;
  return decimal.test(text) ? Number(text.replaceAll("_", "")) : null;
}

/** Wyjątek odwzorowujący `OverflowError`, zgłaszany przy konwersji wartości nieskończonej. */
class PythonOverflowError extends Error {
  override name = "OverflowError";
}

/**
 * Wyznacza część całkowitą liczby przez obcięcie części ułamkowej zgodnie z semantyką funkcji `int()`.
 *
 * @param value Liczba wejściowa.
 * @returns Część całkowita liczby.
 * @throws PythonOverflowError dla wartości nieskończonej.
 */
function truncated(value: number): number {
  if (!Number.isFinite(value)) throw new PythonOverflowError("cannot convert float infinity to integer");
  return Math.trunc(value);
}

/**
 * Ocenia wywołanie narzędzia pod kątem przekroczenia progów czekania na pierwszym planie.
 *
 * @param deps Zależności kontroli czekania.
 * @param tool Nazwa ocenianego narzędzia.
 * @param input Dane wejściowe wywołania narzędzia.
 * @param path Ścieżka pliku progów; domyślnie ścieżka z zależności.
 * @returns Odmowa z uzasadnieniem, gdy próg czekania został przekroczony; w pozostałych przypadkach null.
 */
function checkWait(deps: WaitDeps, tool: string, input: unknown, path: string = deps.limitsFile): WaitDenial | null {
  if (!isPyDict(input)) return null;
  const limits = waitLimits(deps, path);
  const native = nativeToolName(tool);
  const mcp = tool !== native;
  const background = input["run_in_background"] === true || (mcp && input["background"] === true);
  if ((native === "Bash" || native === "PowerShell") && !background) {
    let limitMs = toNumber(input["timeout"]);
    if (limitMs === null && mcp && toNumber(input["timeout_s"]) !== null) limitMs = (toNumber(input["timeout_s"]) as number) * 1000;
    if (limitMs !== null && limitMs > limits.bash_timeout_ms) {
      const params = { limit: truncated(limitMs), threshold: truncated(limits.bash_timeout_ms) };
      return ["deny", routeNotice(deps.notice, "work_mode.wait.bash_timeout", params)];
    }
    const command = pyStr(pyTruthy(input["command"]) ? input["command"] : "");
    if (command && !deps.rules.tooLargeToAnalyse(command) && !deps.rules.inBackground(command, input)) {
      for (const [argv] of deps.rules.commands(command)) {
        if (deps.rules.name(argv) !== "sleep") continue;
        if (deps.rules.sleepSeconds(argv.slice(1)) > limits.sleep_s) {
          const params = { command: argv.slice(0, 3).join(" "), threshold: truncated(limits.sleep_s) };
          return ["deny", routeNotice(deps.notice, "work_mode.wait.sleep", params)];
        }
      }
    }
  }
  if (["danaco_agent_result", "AgentResult"].includes(native.split("__").at(-1) as string)) {
    const wait = toNumber(pyTruthy(input["wait_s"]) ? input["wait_s"] : 0);
    if (wait === null || wait > limits.agent_result_wait_s) {
      const params = { tool: native, value: pyStr(input["wait_s"]), threshold: truncated(limits.agent_result_wait_s) };
      return ["deny", routeNotice(deps.notice, "work_mode.wait.danaco_agent_result", params)];
    }
  }
  return null;
}

export { WAIT_SWITCH, MAIN_AGENT, DEFAULT, PythonOverflowError, limitsWaiting, waitLimits, toNumber, checkWait };
export type { Limits, WaitDenial, WaitRules, WaitDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
