// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/autopilot.
//
// Odpowiedzialność: moduł obsługuje polecenie autopilota, które rozwija pojedyncze zlecenie w ciąg
// istniejących poleceń pracy autonomicznej, zapisuje stan włączenia autopilota oraz prowadzi raport
// okresowy.
//
// Zależności: biblioteka standardowa node:fs, moduł config (grupy zmiennych), typy Clock i
// HookMessages oraz moduły gate/python, python-format i moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { appendFileSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import { isDirectory, joinPaths, pyGet, pyIndex, pyStr, pyTruthy } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";
import { floatOf } from "./python-coerce.ts";
import { PythonDecodeError, isOsError } from "./python-io.ts";
import { ProcessTimeout, decodeText, readPythonFile, runProcess } from "./python-process.ts";
import { PythonJsonError, formatG, isPyDict, parsePythonJson, pyFloat, pyNumber, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

const AUTOPILOT = defineGroup("AUTOPILOT", { CONFIG: { kind: "optional" } });

const DEFAULT: PyDict = {
  version: 1,
  supervisor_minutes: 10,
  chat_silence: true,
  block_production: true,
  limit: "",
  scope_repository_root: true,
  periodic_report_minutes: 30,
};
const REPORT_NAME_PERIODIC = "raport-okresowy.md";

/** Zależności autopilota: repozytorium komunikatów, środowisko, katalog kodu oraz zegar. */
interface AutopilotDeps {
  readonly messages: HookMessages;
  readonly env: EnvSource;
  readonly codeDirectory: string;
  readonly clock: Clock;
}

/** Wartości domyślne mają wyłącznie typy bool, int i str, więc porównanie typu `type(v) is type(domyślna)` sprowadza się do tych trzech. */
function sameType(value: unknown, template: unknown): boolean {
  if (typeof template === "boolean") return typeof value === "boolean";
  if (typeof template === "string") return typeof value === "string";
  return typeof value === "number" && Number.isInteger(value);
}

/** Ustawienia z `autopilot.json`; plik błędny albo nieczytelny daje wartości domyślne. */
function configuration(deps: AutopilotDeps): PyDict {
  const result: PyDict = {};
  for (const [key, value] of Object.entries(DEFAULT)) setKey(result, key, value);
  const file = readGroup(AUTOPILOT, deps.env).CONFIG ?? joinPaths(deps.codeDirectory, "autopilot.json");
  let data: PyValue;
  try {
    data = parsePythonJson(decodeText(readPythonFile(file)));
  } catch (failure) {
    if (isOsError(failure) || failure instanceof PythonDecodeError || failure instanceof PythonJsonError) return result;
    throw failure;
  }
  if (!isPyDict(data)) return result;
  for (const [key, value] of Object.entries(data)) if (Object.hasOwn(DEFAULT, key) && sameType(value, DEFAULT[key])) setKey(result, key, value);
  return result;
}

/**
 * Wyznacza katalog główny repozytorium zawierającego zadany katalog roboczy.
 *
 * @param cwd Katalog roboczy, od którego wyznaczany jest katalog główny repozytorium.
 * @returns Ścieżka katalogu głównego repozytorium albo łańcuch pusty, gdy katalogu nie da się ustalić.
 */
function rootRepository(cwd: string): string {
  if (!cwd || !isDirectory(cwd)) return "";
  let result;
  try {
    result = runProcess(["git", "-c", "safe.directory=*", "-C", cwd, "rev-parse", "--show-toplevel"], { timeoutSeconds: 5 });
  } catch (failure) {
    if (isOsError(failure) || failure instanceof ProcessTimeout) return "";
    throw failure;
  }
  const stdout = decodeText(result.stdoutBytes);
  decodeText(result.stderrBytes);
  return result.returncode === 0 ? pythonStrip(stdout) : "";
}

/** Pary (polecenie, argument) do zastosowania po kolei oraz uwagi dla Danaco Official. */
function expand(deps: AutopilotDeps, argument: string, cwd: string, settings?: PyDict): [[string, string][], string[]] {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const pairs: [string, string][] = [["work-auto", pythonStrip(argument || "")]];
  const notes: string[] = [];
  const minutes = pyIndex(config, "supervisor_minutes");
  if (pyTruthy(minutes)) pairs.push(["danaco-supervision-on", `[${formatG(pyNumber(minutes))}]`]);
  if (pyTruthy(pyIndex(config, "chat_silence"))) pairs.push(["danaco-chat-off", ""]);
  if (pyTruthy(pyIndex(config, "block_production"))) pairs.push(["danaco-production-off", ""]);
  const limit = pyIndex(config, "limit");
  pairs.push(["danaco-work-limit-on", pyStr(pyTruthy(limit) ? limit : "")]);
  if (pyTruthy(pyIndex(config, "scope_repository_root"))) {
    const root = rootRepository(cwd);
    if (root) pairs.push(["danaco-work-scope-on", root]);
    else notes.push(deps.messages.text("work_mode.autopilot.no_repository"));
  }
  return [pairs, notes];
}

/** Zapisuje w `state["autopilot"]` włączenie autopilota; funkcja zmienia `state`. */
function setState(deps: AutopilotDeps, state: PyDict, settings?: PyDict): void {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  setKey(state, "autopilot", {
    enabled: true,
    since: pyFloat(deps.clock.now() / 1000),
    report_every_min: pyIndex(config, "periodic_report_minutes") as PyValue,
    last_report: pyFloat(deps.clock.now() / 1000),
  });
}

/**
 * Rozstrzyga, czy nadszedł termin zapisania kolejnego raportu okresowego autopilota.
 *
 * @param clock Zegar dostarczający bieżący czas, gdy nie podano argumentu now.
 * @param state Stan sesji zawierający wpis autopilota.
 * @param now Opcjonalny bieżący czas w sekundach.
 * @returns Wartość prawda, gdy autopilot jest włączony, praca trwa i upłynął okres między raportami.
 */
function periodicReportDue(clock: Clock, state: PyDict, now?: number): boolean {
  const stored = pyGet(state, "autopilot");
  const autopilot = pyTruthy(stored) ? stored : {};
  if (!pyTruthy(pyGet(autopilot, "enabled")) || !pyTruthy(pyGet(pyIndex(state, "praca"), "wlaczona")) || !pyTruthy(pyGet(autopilot, "report_every_min"))) return false;
  const current = now ?? clock.now() / 1000;
  const last = pyGet(autopilot, "last_report");
  return current - floatOf(pyTruthy(last) ? last : 0) >= floatOf(pyIndex(autopilot, "report_every_min")) * 60;
}

/** Dopisuje wpis do raportu okresowego w katalogu sesji; zwraca ścieżkę albo pusty napis, gdy zapis się nie udał. */
function writeReportPeriodic(deps: AutopilotDeps, sessionDirectory: string, text: string): string {
  if (!sessionDirectory || !isDirectory(sessionDirectory)) return "";
  const path = joinPaths(sessionDirectory, REPORT_NAME_PERIODIC);
  const time = new Date(Math.floor(deps.clock.now() / 1000) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  try {
    appendFileSync(path, deps.messages.text("work_mode.autopilot.report_entry", { time, text }), "utf8");
  } catch (failure) {
    if (isOsError(failure)) return "";
    throw failure;
  }
  return path;
}

/**
 * Składa wiersz opisu stanu autopilota do prezentacji.
 *
 * @param deps Zależności autopilota dostarczające repozytorium komunikatów.
 * @param state Stan sesji zawierający wpis autopilota.
 * @returns Tekst opisu stanu autopilota: włączony wraz z okresem raportu albo wyłączony.
 */
function stateRow(deps: AutopilotDeps, state: PyDict): string {
  const stored = pyGet(state, "autopilot");
  const autopilot = pyTruthy(stored) ? stored : {};
  if (!pyTruthy(pyGet(autopilot, "enabled"))) return deps.messages.text("work_mode.autopilot.off");
  return deps.messages.text("work_mode.autopilot.on", { minutes: pyStr(pyGet(autopilot, "report_every_min")) });
}

export { AUTOPILOT, DEFAULT, REPORT_NAME_PERIODIC, configuration, rootRepository, expand, setState, periodicReportDue, writeReportPeriodic, stateRow };
export type { AutopilotDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
