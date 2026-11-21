// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/supervisor-config.
//
// Odpowiedzialność: moduł wyznacza konfigurację nadzorcy, odczytuje limity czasu obsługi zdarzenia
// wiadomości oraz interpretuje składnię poleceń włączających nadzór, składając z nich rytm nadzoru,
// model oraz wytyczne.
//
// Zależności: biblioteka standardowa node:fs, typy EnvSource, FileLock, Clock i HookMessages, moduły
// python-format, python-path, python-regex, gate/python i python-os oraz moduły pomocnicze
// work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync, realpathSync } from "node:fs";
import type { EnvSource } from "../../../config/index.ts";
import type { FileLock } from "../../../shared/file-lock.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import { pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { pyStr, pyTypeName } from "../gate/python.ts";
import { PythonTypeError, PythonValueError } from "../python-os.ts";
import { configuration as evidenceConfiguration } from "./evidence.ts";
import type { EvidenceDeps } from "./evidence.ts";
import type { GatewayRun, MarkerPort } from "./gateway-runner.ts";
import { PythonAttributeError, isOsErrorKind, isValueErrorKind } from "./python-errors.ts";
import { dictUpdate } from "./python-dict.ts";
import { parseFloatText } from "./python-number.ts";
import { decodeText } from "./python-process.ts";
import { headCodePoints } from "./python-io.ts";
import { PythonFloat, deepCopy, formatG, isPyDict, parsePythonJson, pyNumber, pyTruthy, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/**
 * Zależności nadzorcy; wartości zależne od procesu są wstrzykiwane, aby testy mogły działać na
 * katalogu tymczasowym.
 */
interface SupervisorDeps {
  readonly messages: HookMessages;
  readonly route: (key: string, params?: MessageValues, group?: string | null) => string;
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly lock: FileLock;
  readonly codeDirectory: string;
  readonly nodeName: string;
  readonly account: () => string;
  readonly evidence: EvidenceDeps;
  readonly gatewayRun: GatewayRun;
  readonly marker: MarkerPort | null;
  readonly randomBytes: (length: number) => Uint8Array;
  readonly testsInCommand: (command: string, cwd: string) => [string, string][];
  readonly sleep: (seconds: number) => void;
  readonly pid: number;
}

/** Stała dotyczy: domyślna konfiguracja nadzorcy stosowana przy braku pliku konfiguracji albo braku pola. */
const DEFAULT_CONFIGURATION: PyDict = {
  model_domyslny: "opus-5-5",
  miejsca: { "danaco-official": "danaco-official/subagent-verifier-danaco-official" },
  czas_przegladu_s: 900,
  oczekiwanie_na_odpowiedz_s: 38,
  odpytywanie_s: 5,
  ponowienie_po_bledzie_s: 90,
  skrot_znakow: 60000,
  zdarzenia_pamiec: 600,
  uwag_na_cykl: 3,
  odstep_uwag_s: 300,
  czas_na_poprawe_s: 240,
  kroki_na_poprawe: 3,
  zignorowane_do_blokady: 2,
  eskalacja_po: 3,
  progi: {
    powtorzony_test: 3, powtorzony_agent: 2, podobienstwo_agentow: 0.8, powtorzony_blad: 3, kroki_bez_zmian: 40, minuty_bez_zmian: 20,
    bezpieczenstwo_okno: 30, bezpieczenstwo_najmniej: 8, bezpieczenstwo_udzial: 0.4,
  },
};

const HOOK_LIMIT_PROMPT_DEFAULT_S = 15;
const HOOK_LIMIT_MARGIN_S = 4;
const ARGUMENT = pythonRegex("^\\s*(?:\\[(?P<a>[^\\]]*)\\])?\\s*(?:\\+\\s*\\[(?P<b>[^\\]]*)\\]\\s*)?(?:\\+\\s*\\[(?P<c>[^\\]]*)\\]\\s*)?$", { dotAll: true });
const MINUTES_ONLY = pythonRegex("^(\\d+(?:[.,]\\d+)?)\\s*(?:m|min|minut|minuty)?\\Z");
const PROMPT_HOOK = pythonRegex("(?:danaco-work-hook|danaco-work-hook)\\s+prompt\\b");

/**
 * Odczytuje sformatowany komunikat o zadanym kluczu z repozytorium komunikatów.
 *
 * @param deps Zależności nadzorcy dostarczające repozytorium komunikatów.
 * @param key Klucz komunikatu.
 * @param values Wartości podstawiane w szablonie komunikatu.
 * @returns Sformatowana treść komunikatu.
 */
function msg(deps: SupervisorDeps, key: string, values: MessageValues = {}): string {
  return deps.messages.text(key, values);
}

/**
 * Wyznacza ścieżkę rzeczywistą pliku, rozwijając dowiązania symboliczne.
 *
 * @param path Ścieżka wejściowa.
 * @returns Ścieżka rzeczywista albo ścieżka wejściowa, gdy jej rozwinięcie nie powiodło się.
 */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Konfiguracja z `supervisor.json`. Ustawienia `weryfikacja_znacznikow` są usuwane z pliku
 * produkcyjnego, aby podpis uwag zawsze opierał się na znacznikach roota.
 */
function configuration(deps: SupervisorDeps): PyDict {
  const result = deepCopy(DEFAULT_CONFIGURATION);
  const production = joinPath(deps.codeDirectory, "supervisor.json");
  const file = deps.env["DANACO_SUPERVISOR_CONFIG"] || production;
  let data: PyValue;
  try {
    data = parsePythonJson(decodeText(readFileSync(file)));
  } catch (failure) {
    if (isOsErrorKind(failure) || isValueErrorKind(failure)) return result;
    throw failure;
  }
  if (!isPyDict(data)) {
    if (Array.isArray(data)) throw new PythonTypeError("pop expected at most 1 argument, got 2");
    throw new PythonAttributeError(`'${pyTypeName(data)}' object has no attribute 'pop'`);
  }
  const thresholds: PyValue = Object.hasOwn(data, "progi") ? (data["progi"] as PyValue) : {};
  for (const [key, value] of Object.entries(data)) if (key !== "progi") setKey(result, key, value);
  dictUpdate(result["progi"] as PyDict, thresholds);
  if (realPath(file) === realPath(production)) delete result["weryfikacja_znacznikow"];
  return result;
}

/**
 * Funkcja dotyczy: limit czasu hooka `prompt` tej sesji: z ustawień miejsca (`DANACO_PROFILE`), a bez nich z
 * ustawień zarządzanych serwera.
 */
function hookLimitPromptSeconds(deps: SupervisorDeps, paths: readonly string[] = []): number {
  const candidates = [...paths];
  if (paths.length === 0) {
    const profile = deps.env["DANACO_PROFILE"];
    if (profile) candidates.push(`/${deps.nodeName}/danaco-services/danaco-code-cli/profiles/${profile}/ustawienia.json`);
    candidates.push(joinPath(joinPath(joinPath(joinPath(joinPath(deps.codeDirectory, ".."), ".."), ".."), "danaco-code-cli-config"), `managed/${deps.nodeName}/managed-settings.json`));
  }
  for (const path of candidates) {
    let limits: number[];
    try {
      limits = promptHookTimeouts(parsePythonJson(decodeText(readFileSync(path))));
    } catch (failure) {
      if (isOsErrorKind(failure) || isValueErrorKind(failure) || failure instanceof PythonTypeError || failure instanceof PythonAttributeError) continue;
      throw failure;
    }
    if (limits.length > 0) return Math.min(...limits);
  }
  return HOOK_LIMIT_PROMPT_DEFAULT_S;
}

/**
 * Zwraca wartość jako słownik, wymagając, by wartość była słownikiem.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość jako słownik.
 * @throws PythonAttributeError, gdy wartość nie jest słownikiem.
 */
function requireDict(value: PyValue | undefined): PyDict {
  if (isPyDict(value)) return value;
  throw new PythonAttributeError(`'${pyTypeName(value)}' object has no attribute 'get'`);
}

/**
 * Zwraca wartość jako listę, wymagając, by wartość była iterowalną listą.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość jako lista.
 * @throws PythonTypeError, gdy wartość nie jest listą.
 */
function requireList(value: PyValue | undefined): PyValue[] {
  if (Array.isArray(value)) return value;
  throw new PythonTypeError(`'${pyTypeName(value)}' object is not iterable`);
}

/**
 * Funkcja dotyczy: limity czasu hooków `prompt` z dokumentu ustawień (`hooks.UserPromptSubmit[].hooks[].timeout`).
 */
function promptHookTimeouts(document: PyValue): number[] {
  const hooks = requireDict(document)["hooks"];
  const groups = requireDict(hooks === undefined ? {} : hooks)["UserPromptSubmit"];
  const limits: number[] = [];
  for (const group of requireList(groups === undefined ? [] : groups)) {
    const entries = requireDict(group)["hooks"];
    for (const entry of requireList(entries === undefined ? [] : entries)) {
      const hook = requireDict(entry);
      const command = pyStr(hook["command"] === undefined ? "" : hook["command"]);
      if (!PROMPT_HOOK.exec(command) || !pyTruthy(hook["timeout"])) continue;
      const timeout = hook["timeout"];
      if (typeof timeout === "string") limits.push(parseFloatText(timeout));
      else if (typeof timeout === "number" || typeof timeout === "boolean" || timeout instanceof PythonFloat) limits.push(pyNumber(timeout));
      else throw new PythonTypeError(`float() argument must be a string or a real number, not '${pyTypeName(timeout)}'`);
    }
  }
  return limits;
}

/**
 * Czas oczekiwania hooka `prompt` na odpowiedź nadzorcy: po limicie hooka klient zabija hook,
 * więc odpowiedź wróciłaby dopiero przy następnym kroku.
 */
function waitingTimeOnAnswer(deps: SupervisorDeps, settings: PyDict): number {
  return Math.max(0, Math.min(pyNumber(settings["oczekiwanie_na_odpowiedz_s"]), hookLimitPromptSeconds(deps) - HOOK_LIMIT_MARGIN_S));
}

/** Nadzorca nie nadzoruje siebie: proces w tle dostaje `DANACO_SUPERVISOR_PROCESS=1`. */
function processSupervisor(deps: SupervisorDeps): boolean {
  return deps.env["DANACO_SUPERVISOR_PROCESS"] === "1";
}

/**
 * Ustawienia z `[minuty]+[model]+[wytyczne]`; sam tekst bez nawiasów jest liczbą minut, nazwą
 * modelu albo wytycznymi.
 */
function parseArgument(deps: SupervisorDeps, argument: string, settings?: PyDict): PyDict {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const text = pythonStrip(argument || "");
  const known = evidenceConfiguration(deps.evidence)["modele"] as PyDict;
  let a: string;
  let b: string;
  let c: string;
  if (text && !text.startsWith("[")) {
    const number = MINUTES_ONLY.exec(text.toLowerCase());
    if (number) [a, b, c] = [number[1] as string, "", ""];
    else if (Object.hasOwn(known, text.toLowerCase()) || Object.values(known).includes(text.toLowerCase())) [a, b, c] = ["", text, ""];
    else [a, b, c] = ["", "", text];
  } else {
    const match = ARGUMENT.exec(text);
    if (!match) throw new PythonValueError(msg(deps, "work_mode.supervisor.syntax"));
    [a, b, c] = [match[1] ?? "", match[2] ?? "", match[3] ?? ""];
    if (Object.hasOwn(known, pythonStrip(a).toLowerCase()) && !pythonStrip(b) && !pythonStrip(c)) [a, b] = ["", a];
  }
  let minutes: number | null = null;
  if (pythonStrip(a)) {
    let value: number;
    try {
      value = parseFloatText(pythonStrip(a).replace(",", "."));
    } catch (failure) {
      if (isValueErrorKind(failure)) throw new PythonValueError(msg(deps, "work_mode.supervisor.minutes_not_number", { value: pythonStrip(a) }));
      throw failure;
    }
    if (value < 0 || value > 1440) throw new PythonValueError(msg(deps, "work_mode.supervisor.minutes_range"));
    minutes = value === 0 ? null : value;
  }
  let name = pythonStrip(b).toLowerCase() || pyStr(config["model_domyslny"]);
  const models = evidenceConfiguration(deps.evidence)["modele"] as PyDict;
  let model: string;
  if (Object.hasOwn(models, name)) model = pyStr(models[name]);
  else if (Object.values(models).includes(name)) {
    model = name;
    name = Object.keys(models).find((key) => models[key] === model) as string;
  } else throw new PythonValueError(msg(deps, "work_mode.supervisor.unknown_model", { name: pythonStrip(b), models: Object.keys(models).join(", ") }));
  return { minuty: minutes, model, model_nazwa: name, wytyczne: headCodePoints(pythonStrip(c), 2000) };
}

/** Wytyczne Danaco Official dla tej sesji; gdy brak pola `wytyczne`, używane jest pole `nacisk`. */
function guidelinesSupervision(settings: PyDict): string {
  return pythonStrip(pyStr(pyTruthy(settings["wytyczne"]) ? settings["wytyczne"] : pyTruthy(settings["nacisk"]) ? settings["nacisk"] : ""));
}

/**
 * Składa opis ustawień nadzoru do prezentacji, obejmujący rytm, model oraz wytyczne.
 *
 * @param deps Zależności nadzorcy.
 * @param settings Słownik ustawień nadzoru.
 * @returns Tekstowy opis ustawień nadzoru.
 */
function settingsDescription(deps: SupervisorDeps, settings: PyDict): string {
  const rhythm = pyTruthy(settings["minuty"])
    ? msg(deps, "work_mode.supervisor.rhythm_minutes", { minutes: formatG(settings["minuty"]) })
    : msg(deps, "work_mode.supervisor.rhythm_continuous");
  const guidelines = guidelinesSupervision(settings) ? msg(deps, "work_mode.supervisor.settings_guidelines", { text: guidelinesSupervision(settings) }) : "";
  const model = pyStr(pyTruthy(settings["model_nazwa"]) ? settings["model_nazwa"] : (settings["model"] ?? null));
  return msg(deps, "work_mode.supervisor.settings", { rhythm, model, guidelines });
}

export {
  DEFAULT_CONFIGURATION, HOOK_LIMIT_PROMPT_DEFAULT_S, HOOK_LIMIT_MARGIN_S, configuration, hookLimitPromptSeconds, waitingTimeOnAnswer, processSupervisor,
  parseArgument, guidelinesSupervision, settingsDescription, msg, requireDict, requireList,
};
export type { SupervisorDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
