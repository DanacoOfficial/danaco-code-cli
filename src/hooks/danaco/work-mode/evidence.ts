// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/evidence.
//
// Odpowiedzialność: moduł realizuje tryb pracy z dowodem, będący rozszerzeniem pracy ciągłej o plan
// złożony z punktów, gromadzenie dowodów oraz ocenę weryfikatora.
//
// Zależności: biblioteka standardowa node:fs, typy EnvSource, Clock i HookMessages, moduł
// python-format oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { realpathSync, statSync, writeFileSync } from "node:fs";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, pythonSplitLines, pythonStrip, pythonStripChars, render } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { expandUser, joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { compareText, dirName, globPattern, pyStr, pyTypeName } from "../gate/python.ts";
import { PythonTypeError, PythonValueError, loadsJson, pythonErrorRepr, pythonErrorText } from "../python-os.ts";
import type { GatewayRun } from "./gateway-runner.ts";
import { PythonDecodeError, headCodePoints } from "./python-io.ts";
import { hostPath, sessionsCache, sessionsRoot } from "../host-slots.ts";
import { dictUpdate } from "./python-dict.ts";
import { PythonAttributeError, PythonIndexError, PythonRuntimeError, isOsErrorKind, isValueErrorKind } from "./python-errors.ts";
import { ProcessTimeout, compactLocalStamp, decodeText, isDigits, makeDirectories, pythonInt, readPythonFile, runProcess } from "./python-process.ts";
import { deepCopy, isPyDict, parsePythonJson, pyNumber, pyTruthy, pythonDumps, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/**
 * Typ dotyczy: zależności modułu: komunikaty, trasowanie komunikatów, środowisko, katalogi kodu, konto, zegar
 * i runner.
 */
interface EvidenceDeps {
  readonly messages: HookMessages;
  readonly route: (key: string, params?: MessageValues, group?: string | null) => string;
  readonly env: EnvSource;
  readonly codeDirectory: string;
  readonly scriptsDirectory: string;
  readonly nodeName: string;
  readonly account: () => string;
  readonly clock: Clock;
  readonly gatewayRun: GatewayRun;
}

/** Położenie polecenia Code CLI względem katalogu głównego danych serwera. */
const CODE_CLI_RELATIVE_PATH = "danaco-services/danaco-code-cli/bin/danaco-code-cli";

/** Stała dotyczy: wartości domyślne konfiguracji `evidence.json`. */
const DEFAULT_CONFIGURATION: PyDict = {
  rejestr_decyzji: "",
  model_domyslny: "opus-5-5",
  modele: { "opus-5-5": "claude-opus-5-5", "opus-4-8": "claude-opus-4-8", "sonnet-5-5": "claude-sonnet-5-5" },
  miejsca: { "danaco-official": "danaco-official/subagent-verifier-danaco-official" },
  polecenie_code_cli: "",
  limit_odbic: 3,
  czas_dowodu_s: 120,
  czas_weryfikatora_s: 900,
  proby_weryfikatora: 3,
  limit_planu: 3,
  czas_oceny_planu_s: 600,
  czas_kroku_ms: 15000,
  przegladarka_skrypt: "browser.cjs",
  node: "node",
  node_path: "",
  przegladarki: "",
};

const EVIDENCE_TYPES: readonly string[] = ["polecenie", "przeglądarka", "scenariusz", "akceptacja"];
const STATES_FINISHED: readonly string[] = ["zaliczony", "zaakceptowany"];
const LIMIT_OUTPUT = 4000;

const ARGUMENT_EVIDENCE = pythonRegex("^\\s*\\[(?P<a>[^\\]]*)\\]\\s*(?:\\+\\s*\\[(?P<b>[^\\]]*)\\]\\s*)?(?:\\+\\s*\\[(?P<c>[^\\]]*)\\]\\s*)?$", { dotAll: true });
const HEADER = pythonRegex("^\\s{0,3}#{1,6}\\s*(?:Punkt\\s*)?(\\d+)\\s*[.:)]?\\s*(.*?)\\s*#*\\s*$", { ignoreCase: true });
const HEADER_POINT = pythonRegex("^\\s*Punkt\\s+(\\d+)\\s*[.:)]?\\s*(.*?)\\s*$", { ignoreCase: true });
const HEADER_NUMBER = pythonRegex("^\\s*(\\d+)[.)]\\s+(.+?)\\s*$");
const NEXT_CRITERION = pythonRegex("^\\s*\\**\\s*Kryterium\\s*\\**\\s*:", { ignoreCase: true });
const ROW_KEY = pythonRegex("^\\s*(?:[-*]\\s+)?\\**\\s*([A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]+)\\s*\\**\\s*:\\s*\\**\\s*(.*)$");
const STEP_PREFIX = pythonRegex("^\\s*(?:[-*]|\\d+[.)])\\s*");
const ID_ISSUES = pythonRegex("^[a-z]{1,2}\\d+$");
const SEPARATOR = new RegExp(`[,${PYTHON_SPACE_CLASS}]+`, "u");
const SESSION_DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-/;

const KEYS: Readonly<Record<string, string>> = {
  kryterium: "kryterium", "dowód": "dowod", dowod: "dowod", polecenie: "polecenie", oczekiwane: "oczekiwane",
  adres: "adres", widoczne: "widoczne", kroki: "kroki", "wyjaśnienie": "wyjasnienie", wyjasnienie: "wyjasnienie",
};

/** Łączy człony jak `os.path.join`. */
function pjoin(...parts: string[]): string {
  return parts.reduce((base, part) => joinPath(base, part));
}

/** Funkcja dotyczy: tekst komunikatu klucza z wartościami. */
function msg(deps: EvidenceDeps, key: string, values: MessageValues = {}): string {
  return deps.messages.text(key, values);
}

/** Funkcja dotyczy: lewostronne obcięcie białych znaków Pythona. */
function leftStrip(value: string): string {
  return value.replace(new RegExp(`^[${PYTHON_SPACE_CLASS}]+`, "u"), "");
}

/** Funkcja dotyczy: napis z wartości jak `str()`. */
function asText(value: unknown): string {
  return pyStr(value);
}

/** Funkcja dotyczy: słownik pola albo wyjątek `AttributeError` jak przy niewłaściwym typie. */
function dictOf(value: PyValue | undefined): PyDict {
  if (isPyDict(value)) return value;
  throw new PythonAttributeError(`'${pyTypeName(value)}' object has no attribute 'get'`);
}

/** Funkcja dotyczy: elementy iteracji listy, napisu lub słownika. */
function iterate(value: PyValue | undefined): PyValue[] {
  if (Array.isArray(value)) return [...value];
  if (typeof value === "string") return Array.from(value);
  if (isPyDict(value)) return Object.keys(value);
  throw new PythonTypeError(`'${pyTypeName(value)}' object is not iterable`);
}

/** Czy wartość jest numerem punktu zapisanym jako napis cyfr z opcjonalnymi minusami z przodu. */
function isNumberLike(value: PyValue | undefined): boolean {
  return isDigits(asText(value).replace(/^-+/, ""));
}

/** Funkcja dotyczy: konfiguracja z `evidence.json` (ścieżka z DANACO_EVIDENCE_CONFIG) z wartościami domyślnymi. */
function configuration(deps: EvidenceDeps): PyDict {
  const result = deepCopy(DEFAULT_CONFIGURATION);
  // Domyślne polecenie Code CLI: zmienna DANACO_CODE_CLI_BIN, slot serwera albo bieżący program
  // wykonywalny; plik konfiguracji może je nadpisać.
  result["polecenie_code_cli"] = deps.env["DANACO_CODE_CLI_BIN"] || hostPath("nexus", CODE_CLI_RELATIVE_PATH, deps.env) || process.execPath;
  const file = deps.env["DANACO_EVIDENCE_CONFIG"] || pjoin(deps.codeDirectory, "evidence.json");
  try {
    const loaded = parsePythonJson(decodeText(readPythonFile(file)));
    dictUpdate(result, loaded);
  } catch (failure) {
    if (!isOsErrorKind(failure) && !isValueErrorKind(failure) && !(failure instanceof PythonDecodeError)) throw failure;
  }
  return result;
}

/** Czy argument `/danaco-work-on` ma nawiasy kwadratowe. */
function withEvidence(argument: string): boolean {
  return leftStrip(argument || "").startsWith("[");
}

/** Części `{a, b, c}` z `[A]+[B]+[C]`; niepoprawna postać to `ValueError`. */
function parseArgument(deps: EvidenceDeps, argument: string): { a: string; b: string; c: string } {
  const match = ARGUMENT_EVIDENCE.exec(argument || "");
  if (!match) throw new PythonValueError(msg(deps, "work_mode.evidence.syntax"));
  const [a, b, c] = [match[1] ?? "", match[2] ?? "", match[3] ?? ""];
  if (!pythonStrip(a)) throw new PythonValueError(msg(deps, "work_mode.evidence.empty_a"));
  return { a: pythonStrip(a), b: pythonStrip(b), c: pythonStrip(c) };
}

/** Funkcja dotyczy: identyfikator modelu weryfikatora dla nazwy z części B. */
function modelVerifier(deps: EvidenceDeps, name: string, settings?: PyDict): string {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const models = dictOf(config["modele"]);
  const key = pythonStrip(name || "").toLowerCase() || asText(config["model_domyslny"]);
  if (Object.hasOwn(models, key)) return asText(models[key]);
  if (Object.values(models).some((value) => value === key)) return key;
  throw new PythonValueError(msg(deps, "work_mode.evidence.unknown_model", { name, models: Object.keys(models).join(", ") }));
}

/** Funkcja dotyczy: typ dowodu z napisu albo pusty napis. */
function evidenceKind(value: string): string {
  const kind = pythonStripChars(pythonStrip(value || ""), "`*_ ").toLowerCase();
  const fixed = kind === "przegladarka" ? "przeglądarka" : kind;
  return EVIDENCE_TYPES.includes(fixed) ? fixed : "";
}

/** Funkcja dotyczy: krok scenariusza bez punktora. */
function stepText(line: string): string {
  return pythonStripChars(pythonStrip(line.replace(STEP_PREFIX, "")), "`");
}

/** Funkcja dotyczy: punkty planu w kolejności nagłówków. */
function parsePlan(deps: EvidenceDeps, plan: string): PyDict[] {
  const lines = pythonSplitLines(plan || "");
  const points: { nr: number; tytul: string; pola: Record<string, string> }[] = [];
  let current: { nr: number; tytul: string; pola: Record<string, string> } | null = null;
  let key = "";
  for (const [index, line] of lines.entries()) {
    let header = HEADER.exec(line) ?? HEADER_POINT.exec(line);
    if (!header) {
      const numbered = HEADER_NUMBER.exec(line);
      if (numbered) {
        const next = lines.slice(index + 1).find((candidate) => pythonStrip(candidate) !== "") ?? "";
        if (NEXT_CRITERION.exec(next)) header = numbered;
      }
    }
    if (header) {
      current = { nr: pythonInt(header[1] as string), tytul: pythonStripChars(pythonStrip(header[2] as string), "*"), pola: {} };
      points.push(current);
      key = "";
      continue;
    }
    if (current === null) continue;
    const row = ROW_KEY.exec(line);
    const name = row ? KEYS[(row[1] as string).toLowerCase()] : undefined;
    if (name !== undefined && row) {
      key = name;
      current.pola[name] = pythonStrip(row[2] as string);
    } else if (key && pythonStrip(line)) {
      current.pola[key] = pythonStrip((current.pola[key] as string) + "\n" + pythonStrip(line));
    }
  }
  const result: PyDict[] = [];
  for (const point of points) {
    const fields = point.pola;
    const kind = evidenceKind(fields["dowod"] ?? "");
    if (!fields["kryterium"] || !kind) continue;
    const clean = (name: string, chars: string): string => pythonStrip(pythonStripChars(pythonStrip(fields[name] ?? ""), chars));
    result.push({
      nr: point.nr, tytul: point.tytul, kryterium: fields["kryterium"], dowod: kind,
      polecenie: clean("polecenie", "`"), oczekiwane: clean("oczekiwane", "`"),
      adres: clean("adres", "<>"), widoczne: clean("widoczne", "`"),
      kroki: pythonSplitLines(fields["kroki"] ?? "").map((line) => stepText(line)).filter((step) => step !== ""),
      wyjasnienie: pythonStrip(fields["wyjasnienie"] ?? ""),
      stan: "oczekuje", powod: "", zrzut: "", wynik: "", odbicia: 0, historia: [], uwaga_danaco_official: "",
    });
  }
  return checkPlan(deps, result);
}

/**
 * Odrzuca plan z powtórzonymi numerami albo punktem bez danych dowodu; zwraca punkty rosnąco po
 * numerze.
 */
function checkPlan(deps: EvidenceDeps, points: PyDict[]): PyDict[] {
  const numbers = points.map((point) => point["nr"] as number);
  if (new Set(numbers).size !== numbers.length) throw new PythonValueError(msg(deps, "work_mode.evidence.duplicate_number"));
  for (const point of points) {
    const kind = point["dowod"] as string;
    const missing = kind === "polecenie" ? !point["polecenie"] : kind === "przeglądarka" ? !(point["adres"] && point["widoczne"]) : kind === "scenariusz" ? (point["kroki"] as PyValue[]).length === 0 : false;
    if (missing) {
      const fields = { polecenie: "Polecenie:", "przeglądarka": "Adres: i Widoczne:", scenariusz: "Kroki:" }[kind] as string;
      throw new PythonValueError(msg(deps, "work_mode.evidence.missing_field", { number: point["nr"] as number, kind, fields }));
    }
  }
  return [...points].sort((left, right) => (left["nr"] as number) - (right["nr"] as number));
}

/** Funkcja dotyczy: katalogi sesji o danym początku identyfikatora w układach katalogów sesji. */
function directoriesSessionAboutId(deps: EvidenceDeps, id8: string): string[] {
  const root = sessionsRoot(deps.nodeName, deps.env);
  const trimmed = root.replace(/\/+$/, "");
  const users = deps.env["DANACO_SESSIONS_USERS"] || dirName(trimmed);
  const cache = sessionsCache(deps.nodeName, deps.env);
  const bases = [`${trimmed}/*`, `${users}/*/sessions/*`, `${users}/*/*/sessions/*`];
  if (cache) bases.push(`${cache.replace(/\/+$/, "")}/*/sessions`);
  const result: string[] = [];
  for (const base of bases) {
    for (const middle of ["", "*/"]) {
      for (const sub of ["", "*/subagents/"]) {
        for (const candidate of globPattern(`${base}/${middle}${sub}*-${id8}`)) {
          const real = realPath(candidate);
          const name = candidate.slice(candidate.lastIndexOf("/") + 1);
          if (SESSION_DATE.test(name) && isDirectoryPath(candidate) && !result.includes(real)) result.push(real);
        }
      }
    }
  }
  return result.sort(compareText);
}

/** Ścieżka rzeczywista; brak elementu nie jest błędem (jak `os.path.realpath`). */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Czy ścieżka jest katalogiem (z podążaniem za dowiązaniami). */
function isDirectoryPath(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Czy ścieżka jest plikiem zwykłym (z podążaniem za dowiązaniami). */
function isFilePath(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Funkcja dotyczy: ścieżka pliku planu sesji: pierwsza pasująca albo oczekiwana. */
function planPath(deps: EvidenceDeps, sessionId: string, agent = false): string {
  const root = sessionsRoot(deps.nodeName, deps.env);
  const name = agent ? "plan-dowod-agent.md" : "plan-dowod.md";
  const id8 = headCodePoints(sessionId, 8);
  const matching = directoriesSessionAboutId(deps, id8).filter((directory) => isDirectoryPath(pjoin(directory, "work")));
  return matching.length > 0 ? pjoin(matching[0] as string, "work", name) : pjoin(root, "?", `?-${id8}`, "work", name);
}

/** Funkcja dotyczy: punkty planu z pliku. */
function loadPlanFile(deps: EvidenceDeps, path: string): PyDict[] {
  return parsePlan(deps, decodeText(readPythonFile(path)));
}

/** Funkcja dotyczy: opis punktów planu dla modelu. */
function planDescription(deps: EvidenceDeps, evidence: PyDict): string {
  return (evidence["punkty"] as PyDict[]).map((point) => msg(deps, "work_mode.evidence.plan_line", {
    number: point["nr"] as number, title: asText(point["tytul"]), criterion: asText(point["kryterium"]), kind: asText(point["dowod"]) })).join("\n");
}

/** Funkcja dotyczy: dowód aktywny w kontenerze stanu albo null. */
function activeEvidence(container: PyDict): PyDict | null {
  const evidence = container["dowod"];
  return isPyDict(evidence) && pyTruthy(evidence["aktywny"]) ? evidence : null;
}

/** Typ dotyczy: wynik operacji: powodzenie, tekst dla Danaco Official i tekst dla modelu. */
type Outcome = [boolean, string, string];

/** Włącza tryb z dowodem w kontenerze stanu. */
function initialize(deps: EvidenceDeps, container: PyDict, argument: string, sessionId: string, cwd = "", agent = false, auto = false): Outcome {
  const config = configuration(deps);
  let parts: { a: string; b: string; c: string };
  let model: string;
  try {
    parts = parseArgument(deps, argument);
    model = modelVerifier(deps, parts.b, config);
  } catch (failure) {
    if (!isValueErrorKind(failure)) throw failure;
    return [false, msg(deps, "work_mode.evidence.not_started", { error: pythonErrorText(failure) }), ""];
  }
  const a = parts.a;
  let path = expandUser(a, deps.env["HOME"]);
  if (!path.startsWith("/") && cwd) path = pjoin(cwd, path);
  const evidence: PyDict = { aktywny: true, agent, a, model, uwagi: parts.c, punkty: [], poza_zakresem: [], przypomnienia: 0, plan_plik: planPath(deps, sessionId, agent) };
  if (auto) {
    setKey(evidence, "auto", true);
    setKey(evidence, "plan_zwroty", 0);
  }
  const markdown = a.toLowerCase().endsWith(".md");
  let official: string;
  let modelText: string;
  const execution = msg(deps, "work_mode.evidence.execution_instruction");
  if (auto && markdown && isFilePath(path)) {
    setKey(evidence, "etap", "plan");
    setKey(evidence, "plan_plik", path);
    official = msg(deps, "work_mode.evidence.auto_file_official", { path, model });
    modelText = msg(deps, "work_mode.evidence.auto_file_model", { path });
  } else if (markdown && isFilePath(path)) {
    let points: PyDict[];
    try {
      points = loadPlanFile(deps, path);
    } catch (failure) {
      if (!isValueErrorKind(failure) && !isOsErrorKind(failure)) throw failure;
      return [false, msg(deps, "work_mode.evidence.not_started_plan", { path, error: pythonErrorText(failure) }), ""];
    }
    if (points.length === 0) return [false, msg(deps, "work_mode.evidence.not_started_empty", { path }), ""];
    setKey(evidence, "etap", "wykonanie");
    setKey(evidence, "punkty", points);
    setKey(evidence, "plan_plik", path);
    official = msg(deps, "work_mode.evidence.loaded_official", { path, count: points.length, model, table: table(deps, evidence) });
    modelText = msg(deps, "work_mode.evidence.loaded_model", { path, count: points.length, plan: planDescription(deps, evidence), instruction: execution });
  } else if (auto) {
    setKey(evidence, "etap", "plan");
    official = msg(deps, "work_mode.evidence.auto_task_official", { task: headCodePoints(a, 200), path: evidence["plan_plik"] as string, model });
    const instruction = render(msg(deps, "work_mode.evidence.auto_plan_instruction", { file: "{file}" }), { file: evidence["plan_plik"] as string });
    modelText = msg(deps, "work_mode.evidence.auto_task_model", { task: a, instruction });
  } else {
    setKey(evidence, "etap", "plan");
    official = msg(deps, "work_mode.evidence.task_official", { task: headCodePoints(a, 200), path: evidence["plan_plik"] as string, model });
    if (markdown) official += msg(deps, "work_mode.evidence.task_missing_file", { path, task: headCodePoints(a, 100) });
    const instruction = render(msg(deps, "work_mode.evidence.plan_instruction", { file: "{file}" }), { file: evidence["plan_plik"] as string });
    modelText = msg(deps, "work_mode.evidence.task_model", { task: a, instruction });
  }
  if (parts.c) modelText += deps.messages.appended("work_mode.evidence.verifier_notes_model", { notes: parts.c });
  setKey(container, "dowod", evidence);
  return [true, official, modelText];
}

/** Funkcja dotyczy: punkt o numerze albo null. */
function find(evidence: PyDict, nr: number): PyDict | null {
  return (evidence["punkty"] as PyDict[]).find((point) => point["nr"] === nr) ?? null;
}

/** Funkcja dotyczy: numery punktów oddzielone przecinkami. */
function numberList(numbers: readonly number[]): string {
  return numbers.map((nr) => String(nr)).join(", ");
}

/**
 * Przyjmuje plan z pliku albo zalicza punkty na polecenie Danaco Official.
 *
 * @param deps Zależności trybu pracy z dowodem.
 * @param container Pojemnik stanu zawierający dowód.
 * @param argument Argument polecenia wskazujący zakres przyjęcia.
 * @returns Wynik operacji przyjęcia obejmujący stan powodzenia oraz komunikaty.
 */
function accept(deps: EvidenceDeps, container: PyDict, argument: string): Outcome {
  const evidence = activeEvidence(container);
  if (!evidence) return [false, msg(deps, "work_mode.evidence.no_mode_accept"), ""];
  const target = pythonStrip(argument || "").toLowerCase();
  if (target === "plan") {
    if (evidence["etap"] !== "plan") return [false, msg(deps, "work_mode.evidence.plan_already_accepted"), ""];
    let points: PyDict[];
    try {
      points = loadPlanFile(deps, evidence["plan_plik"] as string);
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException)?.code === "ENOENT") return [false, msg(deps, "work_mode.evidence.plan_not_written", { path: evidence["plan_plik"] as string }), ""];
      if (!isOsErrorKind(failure) && !isValueErrorKind(failure)) throw failure;
      return [false, msg(deps, "work_mode.evidence.plan_invalid", { path: evidence["plan_plik"] as string, error: pythonErrorText(failure) }), ""];
    }
    if (points.length === 0) return [false, msg(deps, "work_mode.evidence.plan_no_points", { path: evidence["plan_plik"] as string }), ""];
    for (const [key, value] of [["etap", "wykonanie"], ["punkty", points], ["przypomnienia", 0], ["plan_ready", false], ["plan_escalated", false]] as [string, PyValue][]) setKey(evidence, key, value);
    return [true, msg(deps, "work_mode.evidence.plan_accepted_official", { count: points.length, table: table(deps, evidence) }),
      msg(deps, "work_mode.evidence.plan_accepted_model", { count: points.length, plan: planDescription(deps, evidence), instruction: msg(deps, "work_mode.evidence.execution_instruction") })];
  }
  const [numbers, , ids, error] = parseScope(deps, target);
  if (error || numbers.length === 0 || ids.length > 0) return [false, error || msg(deps, "work_mode.evidence.accept_usage"), ""];
  if (evidence["etap"] === "plan") return [false, msg(deps, "work_mode.evidence.plan_not_accepted_points"), ""];
  const missing = numbers.filter((nr) => find(evidence, nr) === null);
  if (missing.length > 0) return [false, msg(deps, "work_mode.evidence.no_point", { missing: numberList(missing), points: numberList((evidence["punkty"] as PyDict[]).map((point) => point["nr"] as number)) }), ""];
  for (const nr of numbers) {
    const point = find(evidence, nr) as PyDict;
    setKey(point, "stan", "zaakceptowany");
    setKey(point, "powod", msg(deps, "work_mode.evidence.accepted_reason"));
    delete point["escalation"];
  }
  const list = numberList(numbers);
  if (numbers.length === 1) return [true, msg(deps, "work_mode.evidence.point_accepted_official", { list }), deps.route("work_mode.evidence.point_accepted_model", { list })];
  return [true, msg(deps, "work_mode.evidence.points_accepted_official", { list }), deps.route("work_mode.evidence.points_accepted_model", { list })];
}

/**
 * Funkcja dotyczy: dwie części tekstu po pierwszych białych znakach, jak `str.split(None, 1)` na tekście bez
 * brzegów.
 */
function splitFirst(value: string): string[] {
  const stripped = pythonStrip(value);
  if (stripped === "") return [];
  const match = new RegExp(`^([^${PYTHON_SPACE_CLASS}]+)[${PYTHON_SPACE_CLASS}]+([\\s\\S]*)$`, "u").exec(stripped);
  return match ? [match[1] as string, match[2] as string] : [stripped];
}

/** `/supervision-reject`: punkt wraca do agenta jako niezaliczony. */
function reject(deps: EvidenceDeps, container: PyDict, argument: string): Outcome {
  const evidence = activeEvidence(container);
  if (!evidence) return [false, msg(deps, "work_mode.evidence.no_mode_reject"), ""];
  const parts = splitFirst(argument || "");
  const [numbers, plan, ids, error] = parts.length > 0 ? parseScope(deps, parts[0] as string) : [[] as number[], false, [] as string[], ""];
  if (parts.length === 0 || error || ids.length > 0 || !(numbers.length > 0 || plan)) return [false, error || msg(deps, "work_mode.evidence.reject_usage"), ""];
  const note = parts.length > 1 ? pythonStrip(parts[1] as string) : "";
  if (plan) {
    if (evidence["etap"] !== "plan") return [false, msg(deps, "work_mode.evidence.plan_reject_accepted"), ""];
    if (!note) return [false, msg(deps, "work_mode.evidence.plan_reject_note"), ""];
    for (const [key, value] of [["plan_ready", false], ["plan_escalated", false], ["plan_zwroty", 0], ["plan_uwagi", [note]]] as [string, PyValue][]) setKey(evidence, key, value);
    const next = msg(deps, pyTruthy(evidence["auto"]) ? "work_mode.evidence.plan_returned_auto" : "work_mode.evidence.plan_returned_manual");
    return [true, msg(deps, "work_mode.evidence.plan_returned_official", { note }),
      deps.route("work_mode.evidence.plan_returned_model", { note, path: evidence["plan_plik"] as string, next })];
  }
  if (evidence["etap"] === "plan") return [false, msg(deps, "work_mode.evidence.plan_not_accepted_reject"), ""];
  const missing = numbers.filter((nr) => find(evidence, nr) === null);
  if (missing.length > 0) return [false, msg(deps, "work_mode.evidence.no_point_short", { missing: numberList(missing), points: numberList((evidence["punkty"] as PyDict[]).map((point) => point["nr"] as number)) }), ""];
  const list = numberList(numbers);
  if (!note) return [false, msg(deps, "work_mode.evidence.point_reject_note", { list, range: parts[0] as string }), ""];
  for (const nr of numbers) {
    const point = find(evidence, nr) as PyDict;
    setKey(point, "stan", "niezaliczony");
    setKey(point, "odbicia", 0);
    setKey(point, "uwaga_danaco_official", note);
    setKey(point, "powod", msg(deps, "work_mode.evidence.rejected_reason", { note }));
    delete point["escalation"];
  }
  if (numbers.length === 1) {
    return [true, msg(deps, "work_mode.evidence.point_rejected_official", { list, note }),
      deps.route("work_mode.evidence.point_rejected_model", { list, title: asText((find(evidence, numbers[0] as number) as PyDict)["tytul"]), note })];
  }
  return [true, msg(deps, "work_mode.evidence.points_rejected_official", { list, note }), deps.route("work_mode.evidence.points_rejected_model", { list, note })];
}

/** Funkcja dotyczy: zakres z polecenia decyzji: numery, plan, identyfikatory spraw i opis błędu. */
function parseScope(deps: EvidenceDeps, scope: string): [number[], boolean, string[], string] {
  const numbers: number[] = [];
  let plan = false;
  const ids: string[] = [];
  for (const piece of pythonStrip(scope || "").toLowerCase().split(SEPARATOR)) {
    if (!piece) continue;
    if (piece === "plan") plan = true;
    else if (isDigits(piece)) numbers.push(pythonInt(piece));
    else if (/^\p{Nd}+-\p{Nd}+$/u.test(piece)) {
      const [from, to] = piece.split("-").map((part) => pythonInt(part)) as [number, number];
      if (from > to || to - from > 200) return [[], false, [], msg(deps, "work_mode.evidence.range_bad", { part: piece })];
      for (let nr = from; nr <= to; nr++) numbers.push(nr);
    } else if (/^p\p{Nd}+$/u.test(piece)) numbers.push(pythonInt(piece.slice(1)));
    else if (ID_ISSUES.exec(piece)) ids.push(piece);
    else return [[], false, [], msg(deps, "work_mode.evidence.range_unknown", { part: piece })];
  }
  if (plan && (numbers.length > 0 || ids.length > 0)) return [[], false, [], msg(deps, "work_mode.evidence.range_plan_alone")];
  return [[...new Set(numbers)].sort((left, right) => left - right), plan, ids, ""];
}

/** Sprawa `w1`, akceptacja: punkty przekazane z powodu awarii weryfikatora wracają do kolejki. */
function retryVerifications(evidence: PyDict): number[] {
  const numbers: number[] = [];
  for (const point of evidence["punkty"] as PyDict[]) {
    if (point["stan"] === "przekazany" && point["escalation"] === "verifier") {
      setKey(point, "stan", "oczekuje");
      setKey(point, "powod", "");
      delete point["escalation"];
      numbers.push(point["nr"] as number);
    }
  }
  delete evidence["verification_failures"];
  return numbers;
}

/** Sprawa `w1`, odrzucenie: punkty przekazane z powodu awarii wracają do agenta z uwagą. */
function returnFailuresVerifier(deps: EvidenceDeps, evidence: PyDict, note: string): number[] {
  const numbers: number[] = [];
  for (const point of evidence["punkty"] as PyDict[]) {
    if (point["stan"] === "przekazany" && point["escalation"] === "verifier") {
      setKey(point, "stan", "niezaliczony");
      setKey(point, "odbicia", 0);
      setKey(point, "uwaga_danaco_official", note);
      setKey(point, "powod", msg(deps, "work_mode.evidence.rejected_reason", { note }));
      delete point["escalation"];
      numbers.push(point["nr"] as number);
    }
  }
  delete evidence["verification_failures"];
  return numbers;
}

/** Funkcja dotyczy: prompt weryfikatora planu (znacznik OCENA PLANU). */
function promptPlanEvaluations(deps: EvidenceDeps, evidence: PyDict, points: PyDict[]): string {
  const lines = msg(deps, "work_mode.evidence.plan_review_prompt", { order: asText(evidence["a"] ?? "") }).split("\n");
  if (pyTruthy(evidence["uwagi"])) lines.push(msg(deps, "work_mode.evidence.plan_review_notes", { notes: asText(evidence["uwagi"]) }));
  const notes = (evidence["plan_uwagi"] ?? []) as PyValue[];
  for (const note of notes.slice(-3)) lines.push(msg(deps, "work_mode.evidence.plan_review_previous", { note: asText(note) }));
  lines.push("", msg(deps, "work_mode.evidence.plan_review_points", { count: points.length }));
  for (const point of points) {
    lines.push(msg(deps, "work_mode.evidence.point_block", { nr: point["nr"] as number, title: asText(point["tytul"]), criterion: asText(point["kryterium"]), evidence: asText(point["dowod"]) })
      + (pyTruthy(point["polecenie"]) ? `\n  Polecenie: ${asText(point["polecenie"])}` : "")
      + (pyTruthy(point["oczekiwane"]) ? `\n  Oczekiwane: ${asText(point["oczekiwane"])}` : ""));
  }
  lines.push(...msg(deps, "work_mode.evidence.plan_review_criteria", { irreversible: msg(deps, "work_mode.evidence.irreversible") }).split("\n"));
  return lines.join("\n");
}

/** Funkcja dotyczy: werdykt, uwagi i wymagane akceptacje z odpowiedzi weryfikatora planu. */
function processEvaluationPlan(deps: EvidenceDeps, answer: PyDict | null): [string, string[], number[]] {
  const verdictRaw = answer && pyTruthy(answer) ? answer["werdykt"] : undefined;
  const verdict = pythonStrip(asText(pyTruthy(verdictRaw) ? verdictRaw : "")).toLowerCase();
  if (verdict !== "zatwierdzony" && verdict !== "zwrocony") {
    throw new PythonValueError(msg(deps, "work_mode.evidence.plan_review_bad_verdict", { verdict: verdict || msg(deps, "work_mode.evidence.plan_review_bad_verdict_none") }));
  }
  const data = answer as PyDict;
  const notesRaw = data["uwagi"];
  const notes = (pyTruthy(notesRaw) ? iterate(notesRaw) : [])
    .filter((note) => pythonStrip(asText(note)) !== "").map((note) => headCodePoints(pythonStrip(asText(note)), 500)).slice(0, 10);
  const requiredRaw = data["wymagane_akceptacje"];
  const required = (pyTruthy(requiredRaw) ? iterate(requiredRaw) : []).filter((value) => isNumberLike(value))
    .map((value) => (typeof value === "string" ? pythonInt(value) : (value as number)));
  return [verdict, notes, [...new Set(required)].sort((left, right) => left - right)];
}

/** Funkcja dotyczy: uwagi niewymagające modelu: plan złożony wyłącznie z punktów `akceptacja`. */
function checkPreliminaryPlan(deps: EvidenceDeps, points: PyDict[]): string[] {
  if (points.length > 0 && points.every((point) => point["dowod"] === "akceptacja")) return [msg(deps, "work_mode.evidence.plan_only_acceptance")];
  return [];
}

/** Funkcja dotyczy: odpowiedź weryfikatora planu z limitem czasu oceny planu. */
function evaluatePlan(deps: EvidenceDeps, evidence: PyDict, points: PyDict[], settings?: PyDict): PyDict {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const limited: PyDict = { ...config };
  setKey(limited, "czas_weryfikatora_s", config["czas_oceny_planu_s"] as PyValue);
  return callVerifier(deps, promptPlanEvaluations(deps, evidence, points), evidence["model"] as string, limited);
}

/** `/danaco-work-off`: wyłącza tryb i zwraca tabelę stanu punktów. */
function finish(deps: EvidenceDeps, container: PyDict): string {
  const evidence = activeEvidence(container);
  if (!evidence) return "";
  const text = msg(deps, "work_mode.evidence.finished_by_official", { table: table(deps, evidence) });
  setKey(evidence, "aktywny", false);
  return text;
}

/** Funkcja dotyczy: tabela: Punkt | Stan | Dowód oraz uwagi poza zakresem. */
function table(deps: EvidenceDeps, evidence: PyDict): string {
  const points = evidence["punkty"] as PyDict[] | undefined;
  if (!points || points.length === 0) return msg(deps, "work_mode.evidence.table_no_points");
  const rows = [msg(deps, "work_mode.evidence.table_header")];
  for (const point of points) {
    let description = pyTruthy(point["powod"]) ? asText(point["powod"])
      : msg(deps, point["dowod"] === "akceptacja" ? "work_mode.evidence.table_waiting_official" : "work_mode.evidence.table_not_checked");
    if (pyTruthy(point["zrzut"])) description += msg(deps, "work_mode.evidence.table_screenshot", { path: asText(point["zrzut"]) });
    rows.push(`${asText(point["nr"])}. ${asText(point["tytul"])} | ${asText(point["stan"])} | ${description}`);
  }
  if (pyTruthy(evidence["poza_zakresem"])) rows.push("", msg(deps, "work_mode.evidence.table_out_of_scope"), ...(evidence["poza_zakresem"] as PyValue[]).map((note) => `- ${asText(note)}`));
  return rows.join("\n");
}

/** Czy wszystkie punkty są zakończone. */
function everythingFinished(evidence: PyDict): boolean {
  const points = evidence["punkty"] as PyDict[];
  return points.length > 0 && points.every((point) => STATES_FINISHED.includes(point["stan"] as string));
}

/** Funkcja dotyczy: katalog wyników dowodów sesji, tworzony z prawami 0700. */
function resultsDirectory(deps: EvidenceDeps, storeDirectory: string, session: string): string {
  const directory = pjoin(storeDirectory, "dowody", session, compactLocalStamp(deps.clock.now()));
  makeDirectories(directory, 0o700);
  return directory;
}

/** Funkcja dotyczy: wynik skrócony do limitu. */
function shorten(deps: EvidenceDeps, value: string): string {
  const text = value || "";
  return Array.from(text).length <= LIMIT_OUTPUT ? text : headCodePoints(text, LIMIT_OUTPUT) + msg(deps, "work_mode.evidence.truncated");
}

/** Funkcja dotyczy: kroki przeglądarki dla punktu. */
function stepsBrowser(deps: EvidenceDeps, point: PyDict): PyDict[] {
  if (point["dowod"] === "przeglądarka") {
    return [{ op: "otworz", url: point["adres"] as string, opis: msg(deps, "work_mode.evidence.open_url", { url: asText(point["adres"]) }) },
      { op: "widoczne", cel: point["widoczne"] as string, opis: `widoczne ${asText(point["widoczne"])}` }];
  }
  const result: PyDict[] = [];
  for (const description of point["kroki"] as string[]) {
    let match: RegExpExecArray | null;
    if ((match = pythonRegex("^(?:otw[óo]rz)\\s+(\\S+)$", { ignoreCase: true }).exec(description))) result.push({ op: "otworz", url: match[1] as string, opis: description });
    else if ((match = pythonRegex("^kliknij\\s+(.+)$", { ignoreCase: true }).exec(description))) result.push({ op: "kliknij", cel: pythonStrip(match[1] as string), opis: description });
    else if ((match = pythonRegex("^wpisz\\s+w\\s+ramce\\s+(.+?)\\s*::\\s*(.+?)\\s*=\\s*(.*)$", { ignoreCase: true }).exec(description))) {
      result.push({ op: "wpisz_w_ramce", ramka: pythonStrip(match[1] as string), cel: pythonStrip(match[2] as string), tekst: match[3] as string, opis: description });
    } else if ((match = pythonRegex("^wpisz\\s+(.+?)\\s*=\\s*(.*)$", { ignoreCase: true }).exec(description))) result.push({ op: "wpisz", cel: pythonStrip(match[1] as string), tekst: match[2] as string, opis: description });
    else if ((match = pythonRegex("^widoczne\\s+(.+)$", { ignoreCase: true }).exec(description))) result.push({ op: "widoczne", cel: pythonStrip(match[1] as string), opis: description });
    else if ((match = pythonRegex("^czekaj\\s+(\\d+)", { ignoreCase: true }).exec(description))) result.push({ op: "czekaj", ms: pythonInt(match[1] as string), opis: description });
    else result.push({ op: "nieznany", opis: description });
  }
  return result;
}

/** Typ dotyczy: wynik wykonania dowodu: powodzenie, tekst i ścieżka zrzutu. */
type EvidenceRun = { ok: boolean; tekst: PyValue; zrzut: string };

/** Wykonuje dowód punktu i zwraca jego wynik. */
function runEvidence(deps: EvidenceDeps, point: PyDict, directory: string, cwd: string): EvidenceRun {
  const config = configuration(deps);
  if (point["dowod"] === "polecenie") {
    let result;
    try {
      result = runProcess(["bash", "-c", point["polecenie"] as string], { cwd: cwd || null, timeoutSeconds: config["czas_dowodu_s"] as number, devnull: true });
    } catch (failure) {
      if (failure instanceof ProcessTimeout) return { ok: false, tekst: msg(deps, "work_mode.evidence.command_timeout", { seconds: asText(config["czas_dowodu_s"]) }), zrzut: "" };
      throw failure;
    }
    const out = decodeText(result.stdoutBytes);
    const err = decodeText(result.stderrBytes);
    const output = shorten(deps, out + (pythonStrip(err) ? "\n[stderr]\n" + err : ""));
    const expected = point["oczekiwane"] as string;
    const ok = result.returncode === 0 && (!expected || out.includes(expected));
    let reason = msg(deps, "work_mode.evidence.exit_code", { code: result.returncode });
    if (result.returncode === 0 && expected && !ok) reason += msg(deps, "work_mode.evidence.expected_missing", { text: expected });
    return { ok, tekst: `${reason}\n${output}`, zrzut: "" };
  }
  if (point["dowod"] === "przeglądarka" || point["dowod"] === "scenariusz") {
    const steps = stepsBrowser(deps, point);
    const unknown = steps.find((step) => step["op"] === "nieznany");
    if (unknown) return { ok: false, tekst: msg(deps, "work_mode.evidence.unknown_step", { step: unknown["opis"] as string }), zrzut: "" };
    const screenshot = pjoin(directory, `punkt-${asText(point["nr"])}.png`);
    const description = pjoin(directory, `punkt-${asText(point["nr"])}.json`);
    writeFileSync(description, pythonDumps({ kroki: steps, zrzut: screenshot, czas_kroku_ms: config["czas_kroku_ms"] as PyValue }, false, false), "utf-8");
    const environment: Record<string, string | undefined> = { ...deps.env, NODE_PATH: asText(config["node_path"]), PLAYWRIGHT_BROWSERS_PATH: asText(config["przegladarki"]) };
    const configured = asText(config["przegladarka_skrypt"]);
    const script = configured.startsWith("/") ? configured : pjoin(deps.scriptsDirectory, configured);
    let data: PyValue;
    try {
      const result = runProcess([asText(config["node"]), script, description], { env: environment, timeoutSeconds: config["czas_dowodu_s"] as number, devnull: true });
      const lines = pythonSplitLines(pythonStrip(decodeText(result.stdoutBytes)));
      if (lines.length === 0) throw new PythonIndexError("list index out of range");
      data = loadsJson(lines[lines.length - 1] as string);
    } catch (failure) {
      if (!isOsErrorKind(failure) && !(failure instanceof ProcessTimeout) && !isValueErrorKind(failure) && !(failure instanceof PythonIndexError)) throw failure;
      const text = msg(deps, "work_mode.evidence.browser_unavailable", { error: failure instanceof ProcessTimeout ? failure.repr() : pythonErrorRepr(failure) });
      return { ok: false, tekst: headCodePoints(text, 300), zrzut: "" };
    }
    if (!isPyDict(data)) throw new PythonAttributeError(`'${pyTypeName(data)}' object has no attribute 'get'`);
    const text = pyTruthy(data["ok"]) ? msg(deps, "work_mode.evidence.browser_ok") : (pyTruthy(data["powod"]) ? (data["powod"] as PyValue) : msg(deps, "work_mode.evidence.browser_failed"));
    return { ok: pyTruthy(data["ok"]), tekst: text, zrzut: isFilePath(screenshot) ? screenshot : "" };
  }
  return { ok: false, tekst: msg(deps, "work_mode.evidence.official_decides"), zrzut: "" };
}

/** Funkcja dotyczy: prompt weryfikatora z punktami i wynikami dowodów. */
function promptVerifier(deps: EvidenceDeps, evidence: PyDict, points: PyDict[], results: Map<number, EvidenceRun>, config: PyDict): string {
  const none = msg(deps, "work_mode.evidence.verifier_none");
  const parts = msg(deps, "work_mode.evidence.verifier_prompt_header").split("\n");
  for (const point of points) {
    const result = results.get(point["nr"] as number);
    parts.push(msg(deps, "work_mode.evidence.verifier_point", { number: point["nr"] as number, title: asText(point["tytul"]) }),
      msg(deps, "work_mode.evidence.verifier_criterion", { criterion: asText(point["kryterium"]) }),
      msg(deps, "work_mode.evidence.verifier_kind", { kind: asText(point["dowod"]) }));
    if (pyTruthy(point["wyjasnienie"])) parts.push(msg(deps, "work_mode.evidence.verifier_explanation", { text: asText(point["wyjasnienie"]) }));
    if (pyTruthy(point["uwaga_danaco_official"])) parts.push(msg(deps, "work_mode.evidence.verifier_official_note", { note: asText(point["uwaga_danaco_official"]) }));
    parts.push(msg(deps, result?.ok ? "work_mode.evidence.verifier_result_ok" : "work_mode.evidence.verifier_result_failed"));
    parts.push(msg(deps, "work_mode.evidence.verifier_output", { text: pyTruthy(result?.tekst) ? asText(result?.tekst) : none }));
    parts.push(msg(deps, "work_mode.evidence.verifier_screenshot", { path: result && result.zrzut ? result.zrzut : none }));
    parts.push("");
  }
  if (pyTruthy(evidence["uwagi"])) parts.push(msg(deps, "work_mode.evidence.verifier_notes_header"), asText(evidence["uwagi"]), "");
  const register = config["rejestr_decyzji"];
  if (pyTruthy(register) && isFilePath(asText(register))) parts.push(...msg(deps, "work_mode.evidence.verifier_register", { path: asText(register) }).split("\n"), "");
  parts.push(msg(deps, "work_mode.evidence.verifier_json_only"));
  return parts.join("\n");
}

/**
 * Funkcja dotyczy: obiekt JSON z odpowiedzi weryfikatora: koperta z `result` albo tekst między pierwszym `{` a
 * ostatnim `}`.
 */
function extractJson(deps: EvidenceDeps, text: string): PyDict {
  let body = text;
  try {
    const envelope = loadsJson(body);
    if (isPyDict(envelope) && "result" in envelope && !("punkty" in envelope)) body = asText(envelope["result"]);
    else if (isPyDict(envelope)) return envelope;
  } catch (failure) {
    if (!isValueErrorKind(failure)) throw failure;
  }
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new PythonValueError(msg(deps, "work_mode.evidence.no_json"));
  return loadsJson(body.slice(start, end + 1)) as PyDict;
}

/** Funkcja dotyczy: odpowiedź weryfikatora jako słownik; wyjątek przy błędzie procesu. */
function callVerifier(deps: EvidenceDeps, prompt: string, model: string, settings?: PyDict): PyDict {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const override = deps.env["DANACO_EVIDENCE_VERIFIER"];
  let code: number;
  let stdout: string;
  let stderr: string;
  if (override) {
    const result = runProcess([override, model], { input: Buffer.from(prompt, "utf-8"), env: deps.env, timeoutSeconds: config["czas_weryfikatora_s"] as number });
    code = result.returncode;
    stdout = decodeText(result.stdoutBytes);
    stderr = decodeText(result.stderrBytes);
  } else {
    const profile = dictOf(config["miejsca"])[deps.account()];
    if (!pyTruthy(profile)) throw new PythonRuntimeError(msg(deps, "work_mode.evidence.no_verifier_profile", { account: deps.account() }));
    const result = deps.gatewayRun(profile as string, model, prompt, pyNumber(config["czas_weryfikatora_s"]), config);
    code = result.returncode;
    stdout = result.stdout;
    stderr = result.stderr;
  }
  if (code !== 0) throw new PythonRuntimeError(msg(deps, "work_mode.evidence.verifier_exit", { code, output: headCodePoints(pythonStrip(stderr || stdout), 300) }));
  return extractJson(deps, stdout);
}

function applyVerdicts(deps: EvidenceDeps, evidence: PyDict, points: PyDict[], answer: PyDict, config: PyDict): string[] {
  const verdicts = new Map<number, PyDict>();
  for (const entry of iterate("punkty" in answer ? answer["punkty"] : [])) {
    if (isPyDict(entry) && isNumberLike("nr" in entry ? entry["nr"] : "")) {
      verdicts.set(typeof entry["nr"] === "string" ? pythonInt(entry["nr"]) : (entry["nr"] as number), entry);
    }
  }
  const outOfScope = iterate("uwagi_poza_zakresem" in answer ? answer["uwagi_poza_zakresem"] : []).filter((note) => pyTruthy(note)).map((note) => headCodePoints(asText(note), 300)).slice(0, 20);
  setKey(evidence, "poza_zakresem", outOfScope.length > 0 ? outOfScope : ((evidence["poza_zakresem"] ?? []) as PyValue));
  const escalated: string[] = [];
  for (const point of points) {
    const verdict = verdicts.get(point["nr"] as number);
    const reasonRaw = verdict ? verdict["powod"] : undefined;
    const reason = headCodePoints(pythonStrip(asText(pyTruthy(reasonRaw) ? reasonRaw : "")), 400);
    if (verdict && pyTruthy(verdict) && verdict["werdykt"] === "zaliczony") {
      setKey(point, "stan", "zaliczony");
      setKey(point, "powod", reason || msg(deps, "work_mode.evidence.passed_reason"));
      continue;
    }
    setKey(point, "odbicia", (point["odbicia"] as number) + 1);
    setKey(point, "powod", reason || msg(deps, verdict && pyTruthy(verdict) ? "work_mode.evidence.failed_reason" : "work_mode.evidence.no_verdict_reason"));
    (point["historia"] as PyValue[]).push(point["powod"] as string);
    if ((point["odbicia"] as number) >= pyNumber(config["limit_odbic"])) {
      setKey(point, "stan", "przekazany");
      escalated.push(msg(deps, "work_mode.evidence.escalated", {
        number: point["nr"] as number, title: asText(point["tytul"]), count: point["odbicia"] as number, reason: asText(point["powod"]),
        screenshot: pyTruthy(point["zrzut"]) ? asText(point["zrzut"]) : msg(deps, "work_mode.evidence.verifier_none"),
        history: (point["historia"] as PyValue[]).map((entry) => asText(entry)).join(" | "),
      }));
    } else {
      setKey(point, "stan", "niezaliczony");
    }
  }
  return escalated;
}

/** Funkcja dotyczy: kontekst dla agenta po nieudanej weryfikacji: niezaliczone punkty z powodami. */
function reasonRejections(deps: EvidenceDeps, evidence: PyDict): string {
  const lines = [msg(deps, "work_mode.evidence.bounce_header")];
  for (const point of evidence["punkty"] as PyDict[]) {
    if (point["stan"] !== "niezaliczony") continue;
    lines.push(msg(deps, "work_mode.evidence.bounce_point", { number: point["nr"] as number, title: asText(point["tytul"]), reason: asText(point["powod"]), attempt: point["odbicia"] as number, limit: asText(configuration(deps)["limit_odbic"]) })
      + (pyTruthy(point["uwaga_danaco_official"]) ? msg(deps, "work_mode.evidence.bounce_note", { note: asText(point["uwaga_danaco_official"]) }) : ""));
  }
  return lines.join("\n");
}

/** Z pliku planu czyta wyłącznie `Wyjaśnienie:` istniejących punktów. */
function refreshExplanations(deps: EvidenceDeps, evidence: PyDict): void {
  let current: Map<number, PyDict>;
  try {
    current = new Map(loadPlanFile(deps, evidence["plan_plik"] as string).map((point) => [point["nr"] as number, point]));
  } catch (failure) {
    if (isOsErrorKind(failure) || isValueErrorKind(failure)) return;
    throw failure;
  }
  for (const point of evidence["punkty"] as PyDict[]) {
    const fresh = current.get(point["nr"] as number);
    if (fresh) setKey(point, "wyjasnienie", fresh["wyjasnienie"] as string);
  }
}

/** Punkty, dla których hook uruchamia dowód i weryfikatora. */
function pointsToCheck(evidence: PyDict): PyDict[] {
  return (evidence["punkty"] as PyDict[]).filter((point) => (point["stan"] === "oczekuje" || point["stan"] === "niezaliczony") && point["dowod"] !== "akceptacja");
}

/** Funkcja dotyczy: punkty czekające na Danaco Official. */
function waitsOnDanacoOfficial(evidence: PyDict): PyDict[] {
  const pending = pointsToCheck(evidence);
  return (evidence["punkty"] as PyDict[]).filter((point) => !STATES_FINISHED.includes(point["stan"] as string) && !pending.includes(point));
}

/** Uruchamia dowody punktów i weryfikatora: wyniki dowodów i odpowiedź weryfikatora. */
function checkPoints(deps: EvidenceDeps, storeDirectory: string, session: string, copy: PyDict, points: PyDict[], cwd: string): [Map<number, EvidenceRun>, PyDict] {
  const config = configuration(deps);
  const directory = resultsDirectory(deps, storeDirectory, session);
  const results = new Map<number, EvidenceRun>();
  for (const point of points) results.set(point["nr"] as number, runEvidence(deps, point, directory, cwd));
  const answer = callVerifier(deps, promptVerifier(deps, copy, points, results, config), copy["model"] as string, config);
  return [results, answer];
}

export {
  iterate, DEFAULT_CONFIGURATION, EVIDENCE_TYPES, STATES_FINISHED, LIMIT_OUTPUT, configuration, withEvidence, parseArgument, modelVerifier, parsePlan, checkPlan,
  directoriesSessionAboutId, planPath, loadPlanFile, planDescription, activeEvidence, initialize, find, accept, reject, parseScope, retryVerifications,
  returnFailuresVerifier, promptPlanEvaluations, processEvaluationPlan, checkPreliminaryPlan, evaluatePlan, finish, table, everythingFinished,
  resultsDirectory, stepsBrowser, runEvidence, promptVerifier, extractJson, callVerifier, applyVerdicts, reasonRejections, refreshExplanations,
  pointsToCheck, waitsOnDanacoOfficial, checkPoints,
};
export type { EvidenceDeps, Outcome, EvidenceRun };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
