// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/debugger.
//
// Odpowiedzialność: moduł realizuje debuger, w którym osobny proces przechodzi po plikach kodu
// projektu, a każdą poprawkę zatwierdza w drzewie roboczym gałęzi debugowania.
//
// Zależności: biblioteki standardowe node:crypto, node:fs i node:path oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pythonRightStrip, pythonSplit, pythonSplitLines, pythonStrip, pythonStripChars } from "../python-format.ts";
import type { EnvSource } from "../../../config/index.ts";
import { joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { baseName, compareText, fnmatch, pyRepr, pyStr, pyTypeName, splitExtension } from "../gate/python.ts";
import { PythonValueError, pythonErrorText } from "../python-os.ts";
import { configuration as evidenceConfiguration, extractJson } from "./evidence.ts";
import { dictUpdate } from "./python-dict.ts";
import { PythonAttributeError, PythonIndexError, PythonKeyError, PythonRuntimeError, isOsErrorKind, isValueErrorKind } from "./python-errors.ts";
import { headCodePoints } from "./python-io.ts";
import { decodeText, makeDirectories, pythonInt, readPythonFile, runProcess } from "./python-process.ts";
import { deepCopy, isPyDict, parsePythonJson, pyFloat, pyNumber, pyTruthy, pythonDumps, pythonDumpsIndented, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { resultEnvelope } from "./gateway-runner.ts";
import { teraz } from "./state.ts";
import type { SupervisorDeps } from "./supervisor-config.ts";
import { msg } from "./supervisor-config.ts";
import { NAME as SUPERVISOR_NAME, change, emptyMailbox, hourText, lastItems, load as loadMailbox, nowIso, save as saveMailbox, shorten, withLock } from "./supervisor-mailbox.ts";
import type { MailboxStore } from "./supervisor-mailbox.ts";
import { answersWithData } from "./supervisor.ts";

const NAME = "Danaco Agent";
const SIGNATURE = "Danaco Agent";
const GIT_TIMEOUT_SECONDS = 120;
const DEFAULT_GIT_EMAIL = "support@danaco-group.pl";

const DEFAULT_CONFIGURATION: PyDict = {
  model_domyslny: "opus-5-5",
  miejsca: { "danaco-official": "danaco-official/subagent-executor-danaco-official" },
  czas_pliku_s: 1500,
  czas_pytania_s: 300,
  proby_pliku: 3,
  co_ile_raport: 50,
  oczekiwanie_na_odpowiedz_s: 38,
  odpytywanie_s: 2,
  ponowienie_po_bledzie_s: 120,
  galaz: "debugowanie",
  autor: "Danaco Agent",
  email: "support@danaco-group.pl",
  max_wierszy: 20000,
  max_bajtow: 800000,
  // Powtórzenie rozszerzenia ".cjs" na końcu listy jest celowe i stanowi część kontraktu konfiguracji.
  rozszerzenia: [".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".vue", ".svelte", ".sh", ".bash", ".php", ".go", ".rs", ".java", ".kt", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs",
    ".rb", ".sql", ".css", ".scss", ".html", ".lua", ".pl", ".swift", ".dart", ".service", ".timer", ".cjs"],
  bez_rozszerzenia: ["Dockerfile", "Makefile"],
  wykluczone_katalogi: ["node_modules", ".venv", "venv", "vendor", "dist", "build", "releases", "wydania", "__pycache__", ".git", "target", "coverage", ".next", ".nuxt", "site-packages", "debugowanie"],
  wykluczone_pliki: ["*.min.js", "*.min.css", "*.map", "*.lock", "package-lock.json", "*.generated.*", "*.pb.go", "*_pb2.py"],
};

const ARGUMENT = pythonRegex("^\\s*(?:\\[(?P<a>[^\\]]*)\\])?\\s*(?:\\+\\s*\\[(?P<b>[^\\]]*)\\]\\s*)?$", { dotAll: true });
const PATHS_PATTERN = pythonRegex("^[\\w.\\-*?\\[\\]{}/~]*[/*][\\w.\\-*?\\[\\]{}/~]*$|^[\\w\\-]+\\.\\w{1,6}$");
const READ_LINE = pythonRegex("^\\s*(\\d+)[\\t→]");

const README_HISTORY = `# debugowanie — historia debugera „Danaco Agent”

## Cel
Trwała historia debugowania repozytorium: które pliki kodu debuger już przeczytał (data i skrót treści), co znalazł i które commity zatwierdził.
Dzięki niej ponowne \`/danaco-debugger-on\` (po godzinach albo dniach, także po urwaniu sesji) zaczyna od miejsca, w którym skończył poprzedni
przebieg; pliki zmienione po dacie przeczytania wracają do kolejki. Leży w katalogu projektu, poza katalogiem sesji.

## Kto korzysta
Hook trybów pracy (\`scripts/debugger.py\`) i Danaco Official (czytanie \`historia.md\`). Pliki zapisuje wyłącznie proces debugera.

## Wykaz
| Plik/katalog | Rola | Kto tworzy | Trwały |
|---|---|---|---|
| \`README.md\` | ten opis | debuger | tak |
| \`stan.json\` | pliki z datą przeczytania, skrótem treści, wynikiem, commitem i usterkami; przebiegi | debuger | tak |
| \`historia.md\` | wiersz na każdy plik z poprawką, podsumowania co 50 plików i na koniec przebiegu | debuger | tak |
| \`drzewo/\` | drzewo robocze gałęzi debugowania (\`git worktree\`); poprawki trafiają tu, a sesja główna wciąga je do głównej gałęzi | debuger | tak |

## Sprzątanie
\`stan.json\` rośnie wraz z liczbą plików projektu (kilkaset bajtów na plik). Zakończone debugowanie można usunąć razem z drzewem
(\`git worktree remove\`), tracąc możliwość wznowienia; gałąź \`debugowanie\` zostaje w repozytorium, dopóki jej nie usunięto.
`;

/**
 * Wątek odpowiadający na pytania; w procesie jednowątkowym jego uruchomieniem zajmuje się
 * wywołujący.
 */
interface QuestionThread {
  stop(): void;
  join(timeoutMs: number): void;
}

interface DebuggerDeps extends SupervisorDeps {
  readonly startThread: (body: (stopped: () => boolean, wait: (seconds: number) => void) => void) => QuestionThread;
}

/** Typ dotyczy: stan sesji (`state.Store`) potrzebny procesowi debugera. */
interface DebugStateStore extends MailboxStore {
  load(session: string): PyDict;
  lock<T>(action: () => T): T;
  save(state: PyDict, entry?: PyDict | null): void;
}

interface GitResult {
  readonly returncode: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface ProjectDeps {
  readonly deps: DebuggerDeps;
  readonly config: PyDict;
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Wartość klucza słownika; brak klucza to `KeyError` z kluczem w postaci `repr()`. */
function requireKey(container: PyDict, key: string): PyValue {
  if (!Object.hasOwn(container, key)) throw new PythonKeyError(pyRepr(key));
  return container[key] as PyValue;
}

function dictValue(value: PyValue | undefined, method = "get"): PyDict {
  if (isPyDict(value)) return value;
  throw new PythonAttributeError(`'${pyTypeName(value)}' object has no attribute '${method}'`);
}

function configuration(deps: DebuggerDeps): PyDict {
  const result = deepCopy(DEFAULT_CONFIGURATION);
  const file = deps.env["DANACO_DEBUG_CONFIG"] || joinPath(deps.codeDirectory, "debug.json");
  try {
    dictUpdate(result, parsePythonJson(decodeText(readPythonFile(file))));
  } catch (failure) {
    if (!isOsErrorKind(failure) && !isValueErrorKind(failure)) throw failure;
  }
  return result;
}

/**
 * Ustawienia z `[model]+[uwagi lub zakres]`; słowa wyglądające na ścieżkę albo wzorzec zawężają
 * zakres, reszta to uwagi.
 */
function parseArgument(deps: DebuggerDeps, argument: string, settings?: PyDict): PyDict {
  const config = settings && pyTruthy(settings) ? settings : configuration(deps);
  const text = pythonStrip(argument || "");
  let a: string;
  let b: string;
  if (text && !text.startsWith("[")) [a, b] = ["", text];
  else {
    const match = ARGUMENT.exec(text);
    if (!match) throw new PythonValueError(msg(deps, "work_mode.debugger.syntax"));
    [a, b] = [match[1] ?? "", match[2] ?? ""];
  }
  let name = pythonStrip(a).toLowerCase() || pyStr(config["model_domyslny"]);
  const models = evidenceConfiguration(deps.evidence)["modele"] as PyDict;
  if (!Object.hasOwn(models, name) && !Object.values(models).includes(name) && !pythonStrip(b) && (PATHS_PATTERN.exec(pythonStrip(a)) || pythonSplit(a).length > 1)) {
    [a, b] = ["", a];
    name = pyStr(config["model_domyslny"]);
  }
  let model: string;
  if (Object.hasOwn(models, name)) model = pyStr(models[name]);
  else if (Object.values(models).includes(name)) {
    model = name;
    name = Object.keys(models).find((key) => models[key] === model) as string;
  } else throw new PythonValueError(msg(deps, "work_mode.debugger.unknown_model", { name: pythonStrip(a), models: Object.keys(models).join(", ") }));
  const words = pythonSplit(b);
  const scope = words.map((word) => pythonStripChars(word, ",;")).filter((word) => PATHS_PATTERN.exec(word));
  const notes = words.filter((word) => !scope.includes(pythonStripChars(word, ",;"))).join(" ");
  return { model, model_nazwa: name, uwagi: headCodePoints(pythonStrip(notes), 2000), zakres: scope.slice(0, 20) };
}

function settingsDescription(settings: PyDict): string {
  const parts = [`model ${pyStr(pyTruthy(settings["model_nazwa"]) ? settings["model_nazwa"] : (settings["model"] ?? null))}`];
  if (pyTruthy(settings["zakres"])) parts.push("zakres: " + (settings["zakres"] as string[]).join(", "));
  if (pyTruthy(settings["uwagi"])) parts.push("uwagi: " + (settings["uwagi"] as string));
  return parts.join("; ");
}

/**
 * Wywołanie gita w katalogu; autor commitów pochodzi z konfiguracji, a pozostałe wywołania nie
 * tworzą commitów.
 */
function git(env: EnvSource, directory: string, args: readonly string[], config: PyDict = {}, input?: string): GitResult {
  const author = pyStr(Object.hasOwn(config, "autor") ? config["autor"] : NAME);
  const email = pyStr(Object.hasOwn(config, "email") ? config["email"] : DEFAULT_GIT_EMAIL);
  const result = runProcess(["git", "-c", "safe.directory=*", "-c", `user.name=${author}`, "-c", `user.email=${email}`, "-C", directory, ...args], {
    ...(input === undefined ? {} : { input: Buffer.from(input, "utf-8") }), timeoutSeconds: GIT_TIMEOUT_SECONDS, env,
  });
  return { returncode: result.returncode, stdout: decodeText(result.stdoutBytes), stderr: decodeText(result.stderrBytes) };
}

/** Katalog główny repozytorium git sesji albo null, gdy `cwd` nie jest w repozytorium. */
function rootRepo(env: EnvSource, cwd: string): string | null {
  if (!cwd || !isDirectory(cwd)) return null;
  const result = git(env, cwd, ["rev-parse", "--show-toplevel"]);
  return result.returncode === 0 && pythonStrip(result.stdout) ? pythonStrip(result.stdout) : null;
}

/**
 * Katalog historii debugowania: podkatalog `debugowanie` katalogu projektu (z nazwą repozytorium),
 * a poza projektem podkatalog `danaco-debugowanie` katalogu `.git`.
 */
function directoryDebugging(root: string): string {
  const path = realPath(root);
  const parts = path.split("/");
  for (let index = 0; index < parts.length - 1; index++) {
    if (parts[index] === "danaco-projects") return joinPath(joinPath(parts.slice(0, index + 2).join("/") || "/", "debugowanie"), baseName(path));
  }
  return joinPath(joinPath(root, ".git"), "danaco-debugowanie");
}

/** Dopisuje katalog debugowania do `.git/info/exclude`, gdy leży w repozytorium poza `.git`. */
function addExclusion(root: string, directory: string): void {
  const prefix = realPath(root) + "/";
  const real = realPath(directory);
  if (!real.startsWith(prefix) || (real + "/").includes("/.git/")) return;
  const relativePath = relative(realPath(root), real).split("/")[0] as string;
  const file = joinPath(joinPath(joinPath(root, ".git"), "info"), "exclude");
  try {
    const content = existsSync(file) ? decodeText(readFileSync(file)) : "";
    if (!pythonSplitLines(content).includes(`${relativePath}/`)) appendFileSync(file, `${relativePath}/\n`, "utf-8");
  } catch (failure) {
    if (!isOsErrorKind(failure)) throw failure;
  }
}

function isCodeFile(relativePath: string, config: PyDict): boolean {
  const parts = relativePath.split("/");
  if (parts.slice(0, -1).some((part) => (config["wykluczone_katalogi"] as string[]).includes(part))) return false;
  const name = parts[parts.length - 1] as string;
  if ((config["wykluczone_pliki"] as string[]).some((pattern) => fnmatch(name, pattern))) return false;
  return (config["rozszerzenia"] as string[]).includes(splitExtension(name)[1].toLowerCase()) || (config["bez_rozszerzenia"] as string[]).includes(name);
}

function countNewlines(data: Buffer): number {
  let count = 0;
  for (const byte of data) if (byte === 0x0a) count++;
  return count;
}

function textAndReasonable(path: string, config: PyDict): boolean {
  let data: Buffer;
  try {
    if (statSync(path).size > pyNumber(config["max_bajtow"])) return false;
    data = readFileSync(path);
  } catch (failure) {
    if (isOsErrorKind(failure)) return false;
    throw failure;
  }
  return !data.subarray(0, 8000).includes(0x00) && countNewlines(data) <= pyNumber(config["max_wierszy"]);
}

function inScope(relativePath: string, scope: readonly string[]): boolean {
  if (scope.length === 0) return true;
  for (const raw of scope) {
    const pattern = pythonStripChars(raw, "/");
    if (relativePath === pattern || relativePath.startsWith(pattern + "/") || fnmatch(relativePath, pattern) || fnmatch(baseName(relativePath), pattern)) return true;
  }
  return false;
}

/**
 * Funkcja dotyczy: pliki kodu projektu w kolejności powstania: według commita wprowadzającego plik, potem
 * nieśledzone według daty.
 */
function filesList(env: EnvSource, root: string, config: PyDict, scope: readonly string[]): string[] {
  const tracked = new Set(git(env, root, ["ls-files", "-z"]).stdout.split("\0").filter((path) => path));
  const order: string[] = [];
  const seen = new Set<string>();
  const history = git(env, root, ["log", "--reverse", "--diff-filter=A", "--name-only", "--format=%x00", "HEAD"]).stdout;
  for (const block of history.split("\0")) {
    for (const path of pythonSplitLines(block)) {
      if (path !== "" && tracked.has(path) && !seen.has(path)) {
        seen.add(path);
        order.push(path);
      }
    }
  }
  order.push(...[...tracked].filter((path) => !seen.has(path)).sort(compareText));
  const untracked = git(env, root, ["ls-files", "-z", "--others", "--exclude-standard"]).stdout.split("\0").filter((path) => path);
  const modified = (path: string): number => {
    try {
      return statSync(join(root, path)).mtimeMs / 1000;
    } catch {
      return 0;
    }
  };
  order.push(...untracked.map((path) => ({ path, time: modified(path) })).sort((left, right) => left.time - right.time).map((entry) => entry.path));
  return order.filter((path) => isCodeFile(path, config) && inScope(path, scope) && textAndReasonable(join(root, path), config));
}

function fileHash(path: string): string | null {
  try {
    return createHash("sha1").update(readFileSync(path)).digest("hex");
  } catch (failure) {
    if (isOsErrorKind(failure)) return null;
    throw failure;
  }
}

/**
 * Klasa dotyczy: katalog debugowania jednego repozytorium: stan, historia i drzewo robocze gałęzi debugowania.
 */
class Project {
  readonly root: string;
  readonly config: PyDict;
  readonly directory: string;
  readonly stateFile: string;
  readonly history: string;
  readonly tree: string;
  readonly branch: string;
  readonly #deps: DebuggerDeps;

  constructor(deps: DebuggerDeps, root: string, config: PyDict) {
    this.#deps = deps;
    this.root = root;
    this.config = config;
    this.directory = directoryDebugging(root);
    this.stateFile = joinPath(this.directory, "stan.json");
    this.history = joinPath(this.directory, "historia.md");
    this.tree = joinPath(this.directory, "drzewo");
    this.branch = pyStr(config["galaz"]);
  }

  prepareDirectory(): void {
    mkdirSync(this.directory, { recursive: true });
    addExclusion(this.root, this.directory);
    const readme = joinPath(!this.directory.includes("danaco-debugowanie") ? dirname(this.directory) : this.directory, "README.md");
    if (!existsSync(readme)) writeFileSync(readme, README_HISTORY, "utf-8");
  }

  lock<T>(action: () => T): T {
    return this.#deps.lock.exclusive(joinPath(this.directory, ".blokada"), action);
  }

  load(): PyDict {
    try {
      const data = parsePythonJson(decodeText(readPythonFile(this.stateFile)));
      if (isPyDict(data)) {
        if (!Object.hasOwn(data, "pliki")) setKey(data, "pliki", {});
        if (!Object.hasOwn(data, "przebiegi")) setKey(data, "przebiegi", []);
        return data;
      }
    } catch (failure) {
      if (!isOsErrorKind(failure) && !isValueErrorKind(failure)) throw failure;
    }
    return { wersja: 1, repo: this.root, galaz: this.branch, drzewo: this.tree, pliki: {}, przebiegi: [], razem: 0 };
  }

  save(data: PyDict): void {
    const temporary = `${this.stateFile}.${Buffer.from(this.#deps.randomBytes(4)).toString("hex")}.nowy`;
    writeFileSync(temporary, pythonDumpsIndented(data, 1, false), "utf-8");
    renameSync(temporary, this.stateFile);
  }

  appendHistories(line: string): void {
    const isNew = !existsSync(this.history);
    if (isNew) appendFileSync(this.history, msg(this.#deps, "work_mode.debugger.history_header", { repo: this.root, count: pyStr(this.config["co_ile_raport"]) }), "utf-8");
    appendFileSync(this.history, pythonRightStrip(line) + "\n", "utf-8");
  }

  prepareTree(): string | null {
    const head = git(this.#deps.env, this.root, ["rev-parse", "HEAD"]);
    if (head.returncode !== 0) return msg(this.#deps, "work_mode.debugger.no_commit");
    if (existsSync(joinPath(this.tree, ".git"))) {
      git(this.#deps.env, this.tree, ["merge", "--no-edit", "--no-verify", pythonStrip(head.stdout)], this.config);
      if (git(this.#deps.env, this.tree, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).returncode === 0) {
        git(this.#deps.env, this.tree, ["merge", "--abort"]);
        return msg(this.#deps, "work_mode.debugger.merge_conflict");
      }
      return null;
    }
    const exists = git(this.#deps.env, this.root, ["rev-parse", "-q", "--verify", `refs/heads/${this.branch}`]).returncode === 0;
    const result = git(this.#deps.env, this.root, exists ? ["worktree", "add", this.tree, this.branch] : ["worktree", "add", "-b", this.branch, this.tree, "HEAD"], this.config);
    if (result.returncode !== 0) {
      const lines = pythonSplitLines(pythonStrip(result.stderr || result.stdout));
      if (lines.length === 0) throw new PythonIndexError("list index out of range");
      return msg(this.#deps, "work_mode.debugger.worktree_failed", { error: headCodePoints(lines[lines.length - 1] as string, 200) });
    }
    return null;
  }

  /** Metoda dotyczy: pliki jeszcze nieprzeczytane i pliki zmienione po przeczytaniu, w kolejności powstania. */
  queue(scope: readonly string[]): [string[], string[]] {
    const data = this.load();
    const fresh: string[] = [];
    const changed: string[] = [];
    const files = data["pliki"] as PyDict;
    for (const path of filesList(this.#deps.env, this.root, this.config, scope)) {
      const info = Object.hasOwn(files, path) ? files[path] : null;
      const source = joinPath(this.tree, path);
      const current = existsSync(source) ? fileHash(source) : fileHash(joinPath(this.root, path));
      if (info === null || info === undefined || (isPyDict(info) && (info["wynik"] === "niepelny" || info["wynik"] === "blad"))) fresh.push(path);
      else if (dictValue(info)["hash"] !== current) changed.push(path);
    }
    return [fresh, changed];
  }
}

function promptFile(deps: DebuggerDeps, path: string, lines: number, notes: string, missing: [number, number][] | null): string {
  const parts = msg(deps, "work_mode.debugger.file_prompt", { path, lines }).split("\n");
  if (missing && missing.length > 0) parts.push("", msg(deps, "work_mode.debugger.file_prompt_missing", { ranges: missing.map(([from, to]) => `${String(from)}-${String(to)}`).join(", ") }));
  if (notes) parts.push("", msg(deps, "work_mode.debugger.file_prompt_notes"), notes);
  parts.push("", msg(deps, "work_mode.debugger.file_prompt_json"));
  return parts.join("\n");
}

/**
 * Funkcja dotyczy: argumenty protokołu przebiegu: `stream-json` do sprawdzenia pokrycia pliku albo, dla pytania,
 * `json` z narzędziami tylko do odczytu.
 */
function debuggerArguments(readOnly = false): string[] {
  if (readOnly) return ["--output-format", "json", "--tools", "Read,Grep,Glob"];
  return ["--output-format", "stream-json", "--verbose"];
}

function runEvents(stdout: string): PyDict[] {
  const events: PyDict[] = [];
  for (const line of pythonSplitLines(stdout)) {
    if (!line.startsWith("{")) continue;
    try {
      events.push(parsePythonJson(line) as PyDict);
    } catch (failure) {
      if (!isValueErrorKind(failure)) throw failure;
    }
  }
  return events;
}

/** Numery wierszy pliku, które zwrócił Read; liczy się wynik narzędzia, nie samo wywołanie. */
function coverage(events: PyDict[], tree: string, path: string, lines: number): Set<number> {
  const target = realPath(joinPath(tree, path));
  const identifiers = new Set<string>();
  const covered = new Set<number>();
  for (const event of events) {
    const message = pyTruthy(event["message"]) ? dictValue(event["message"]) : {};
    const content = message["content"];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!isPyDict(block)) continue;
      if (block["type"] === "tool_use" && block["name"] === "Read") {
        const input = pyTruthy(block["input"]) ? dictValue(block["input"]) : {};
        const file = pyStr(pyTruthy(input["file_path"]) ? input["file_path"] : "");
        if (file && realPath(joinPath(tree, file)) === target) identifiers.add(pyStr(block["id"] ?? null));
      } else if (block["type"] === "tool_result" && identifiers.has(pyStr(block["tool_use_id"] ?? null))) {
        const result = block["content"];
        const text = typeof result === "string" ? result : Array.isArray(result) ? result.filter(isPyDict).map((part) => pyStr(pyTruthy(part["text"]) ? part["text"] : "")).join(" ") : "";
        for (const line of pythonSplitLines(text)) {
          const match = READ_LINE.exec(line);
          if (match) covered.add(pythonInt(match[1] as string));
        }
      }
    }
  }
  return new Set([...covered].filter((number) => number >= 1 && number <= Math.max(lines, 1)));
}

function missingRanges(covered: Set<number>, lines: number): [number, number][] {
  const ranges: [number, number][] = [];
  let start: number | null = null;
  for (let number = 1; number <= lines; number++) {
    if (!covered.has(number) && start === null) start = number;
    else if (covered.has(number) && start !== null) {
      ranges.push([start, number - 1]);
      start = null;
    }
  }
  if (start !== null) ranges.push([start, lines]);
  return ranges;
}

/**
 * Funkcja dotyczy: obiekt JSON z końcowej odpowiedzi modelu: `usterki` i `podsumowanie`; pusty słownik, gdy go
 * brak.
 */
function agentAnswer(deps: DebuggerDeps, events: PyDict[]): PyDict {
  for (const event of [...events].reverse()) {
    if (event["type"] !== "result") continue;
    try {
      return extractJson(deps.evidence, pythonDumps({ result: pyStr(pyTruthy(event["result"]) ? event["result"] : "") }));
    } catch (failure) {
      if (!isValueErrorKind(failure)) throw failure;
    }
  }
  return {};
}

interface RunOutput {
  readonly returncode: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runRun(deps: DebuggerDeps, settings: PyDict, config: PyDict, project: Project, prompt: string): RunOutput {
  const override = deps.env["DANACO_DEBUG_PROGRAM"];
  if (override) {
    const result = runProcess([override, pyStr(settings["model"])], { input: Buffer.from(prompt, "utf-8"), env: deps.env, timeoutSeconds: config["czas_pliku_s"] as number, cwd: project.tree });
    return { returncode: result.returncode, stdout: decodeText(result.stdoutBytes), stderr: decodeText(result.stderrBytes) };
  }
  const profile = pyTruthy(config["miejsce"]) ? config["miejsce"] : dictValue(config["miejsca"])[deps.account()];
  if (!pyTruthy(profile)) throw new PythonRuntimeError(`brak profilu debugera dla konta ${deps.account()} w debug.json`);
  return deps.gatewayRun(profile as string, pyStr(settings["model"]), prompt, pyNumber(config["czas_pliku_s"]), config, { arguments: debuggerArguments(), cwd: project.tree });
}

/**
 * Każdy zmieniony plik drzewa roboczego dostaje osobny commit; plik skopiowany do drzewa i
 * niezmieniony przez model commita nie dostaje.
 */
function approveChanges(deps: DebuggerDeps, project: Project, path: string, defects: PyDict[], hashBefore: string | null = null): PyDict[] {
  const status = git(deps.env, project.tree, ["status", "--porcelain", "-z", "--untracked-files=all"]).stdout.split("\0");
  const changed = status.filter((entry) => entry.length > 3 && pythonStrip(entry.slice(0, 2)) !== "").map((entry) => entry.slice(3));
  const result: PyDict[] = [];
  for (const file of changed) {
    if (file === path && hashBefore !== null && fileHash(joinPath(project.tree, file)) === hashBefore && git(deps.env, project.tree, ["ls-files", "--error-unmatch", "--", file]).returncode !== 0) continue;
    let descriptions: string[];
    if (file === path) {
      descriptions = defects.slice(0, 8).map((defect) => `wiersz ${pyStr(Object.hasOwn(defect, "wiersz") ? defect["wiersz"] : "?")}: ${shorten(Object.hasOwn(defect, "opis") ? defect["opis"] : "", 140)} — ${shorten(Object.hasOwn(defect, "poprawka") ? defect["poprawka"] : "", 140)}`);
    } else descriptions = [msg(deps, "work_mode.debugger.change_outside")];
    let shortDescription: string;
    let fix: string;
    if (file === path && defects.length > 0) {
      const main = defects[0] as PyDict;
      shortDescription = shorten(pyStr(pyTruthy(main["opis"]) ? main["opis"] : "poprawka"), 220) + (defects.length > 1 ? ` (+${String(defects.length - 1)} kolejnych)` : "");
      fix = shorten(pyStr(pyTruthy(main["poprawka"]) ? main["poprawka"] : ""), 220);
    } else [shortDescription, fix] = ["poprawka", ""];
    const message = `Debugowanie: ${file}: ${shorten(shortDescription, 90)}\n\n` + descriptions.map((line) => `- ${line}`).join("\n")
      + `\n\nDebuger ${SIGNATURE}.\n\nCo-Authored-By: Danaco Code CLI <support@danaco-group.pl>\n`;
    if (git(deps.env, project.tree, ["add", "--", file]).returncode !== 0) continue;
    if (git(deps.env, project.tree, ["commit", "-q", "--no-verify", "-m", message, "--", file], project.config).returncode !== 0) continue;
    const sha = pythonStrip(git(deps.env, project.tree, ["rev-parse", "--short", "HEAD"]).stdout);
    result.push({ plik: file, commit: sha, opis: shortDescription, poprawka: fix });
  }
  return result;
}

function mailboxKey(session: string): string {
  return "debug-" + session;
}

/** Funkcja dotyczy: wiersz dla Danaco Official i opcjonalnie zgłoszenie commitu dla agenta sesji głównej. */
function mailboxAppend(deps: DebuggerDeps, store: MailboxStore, session: string, text: string, report: string | null = null): void {
  change(deps, store, mailboxKey(session), (data) => {
    const entries = data["wpisy"] as PyValue[];
    entries.push({ czas: pyFloat(deps.clock.now() / 1000), tekst: `${hourText(deps)} — ${text}`, pokazany: false });
    setKey(data, "wpisy", entries.slice(-80));
    if (report) {
      if (!Object.hasOwn(data, "zgloszenia")) setKey(data, "zgloszenia", []);
      const reports = data["zgloszenia"] as PyValue[];
      reports.push({ id: Buffer.from(deps.randomBytes(3)).toString("hex"), czas: pyFloat(deps.clock.now() / 1000), tekst: report, status: "czeka" });
      setKey(data, "zgloszenia", reports.slice(-60));
    }
  });
}

function textReports(deps: DebuggerDeps, project: Project, commit: PyDict): string {
  return deps.route("work_mode.debugger.report_commit", {
    signature: SIGNATURE, branch: project.branch, tree: project.tree, commit: commit["commit"] as string, file: commit["plik"] as string, issue: commit["opis"] as string,
    fix: pyTruthy(commit["poprawka"]) ? msg(deps, "work_mode.debugger.report_fix", { fix: commit["poprawka"] as string }) : "",
  });
}

/**
 * Funkcja dotyczy: hook PreToolUse i UserPromptSubmit agenta głównego: zgłoszenia commitów dla agenta i wiersze
 * dla Danaco Official, bez czekania.
 */
function atTool(deps: DebuggerDeps, session: string, store: MailboxStore): { kontekst: string; komunikat: string } {
  const result = { kontekst: "", komunikat: "" };
  const exists = existsSync(joinPath(joinPath(store.katalog, "nadzor"), mailboxKey(session) + ".json"));
  const early = exists ? loadMailbox(store, mailboxKey(session)) : null;
  if (!early) return result;
  const waiting = (Object.hasOwn(early, "zgloszenia") ? (early["zgloszenia"] as PyDict[]) : []).some((report) => report["status"] === "czeka");
  if (!(waiting || (early["wpisy"] as PyDict[]).some((entry) => !pyTruthy(entry["pokazany"])) || (early["pytania"] as PyDict[]).some((question) => pyTruthy(question["odpowiedz"]) && !pyTruthy(question["pokazana"])))) return result;
  change(deps, store, mailboxKey(session), (data) => {
    const pending = (Object.hasOwn(data, "zgloszenia") ? (data["zgloszenia"] as PyDict[]) : []).filter((report) => report["status"] === "czeka");
    for (const report of pending) setKey(report, "status", "dostarczone");
    if (pending.length > 0) result.kontekst = pending.map((report) => report["tekst"] as string).join("\n");
    const lines = (data["wpisy"] as PyDict[]).filter((entry) => !pyTruthy(entry["pokazany"])).map((entry) => `${NAME}: ${pyStr(entry["tekst"])}`);
    for (const entry of data["wpisy"] as PyDict[]) setKey(entry, "pokazany", true);
    const answers = answersWithData(deps, data).replaceAll(SUPERVISOR_NAME, NAME);
    result.komunikat = [...lines, answers].filter((part) => part).join("\n");
  });
  return result;
}

/**
 * Czysta skrzynka debugera po włączeniu; stan projektu zostaje, więc wznowienie zaczyna od
 * miejsca zakończenia.
 */
function enable(deps: DebuggerDeps, store: MailboxStore, session: string): void {
  withLock(deps, store, mailboxKey(session), () => {
    const data = emptyMailbox();
    setKey(data, "zgloszenia", []);
    setKey(data, "biezacy", "");
    setKey(data, "w_kolejce", 0);
    saveMailbox(deps, store, mailboxKey(session), data);
  });
}

function stateSummary(deps: DebuggerDeps, project: Project | null, mailbox: PyDict, settings: PyDict): string {
  const lines: string[] = [];
  if (pyTruthy(settings["model"]) || pyTruthy(settings["model_nazwa"])) {
    lines.push(msg(deps, "work_mode.debugger.status_on", { name: NAME, settings: settingsDescription(settings), state: msg(deps, pyTruthy(settings["wlaczony"]) ? "work_mode.debugger.status_running" : "work_mode.debugger.status_off") }));
  } else lines.push(msg(deps, "work_mode.debugger.status_never", { name: NAME }));
  if (project !== null) {
    const files = project.load()["pliki"] as PyDict;
    const fixed = Object.values(files).filter((entry) => dictValue(entry)["wynik"] === "poprawiony").length;
    lines.push(msg(deps, "work_mode.debugger.status_repo", { repo: project.root, branch: project.branch, read: Object.keys(files).length, fixed }));
    if (pyTruthy(mailbox["biezacy"])) lines.push(msg(deps, "work_mode.debugger.status_current", { file: mailbox["biezacy"] as string, queue: pyStr(Object.hasOwn(mailbox, "w_kolejce") ? mailbox["w_kolejce"] : "?") }));
    lines.push(msg(deps, "work_mode.debugger.status_history", { path: project.history }));
  }
  const entries = Object.hasOwn(mailbox, "wpisy") ? (mailbox["wpisy"] as PyDict[]) : [];
  for (const entry of lastItems(entries, 6)) lines.push(`- ${pyStr(entry["tekst"])}`);
  return lines.join("\n");
}

/** Funkcja składa odpowiedź na polecenie `/debugger-question` bez pytania: oczekujące odpowiedzi i stan debugera. */
function summary(deps: DebuggerDeps, store: MailboxStore, session: string, settings: PyDict): string {
  const project = pyTruthy(settings["repo"]) ? new Project(deps, settings["repo"] as string, configuration(deps)) : null;
  return change(deps, store, mailboxKey(session), (data) => {
    const answers = answersWithData(deps, data).replaceAll(SUPERVISOR_NAME, NAME);
    const text = stateSummary(deps, project, data, settings);
    return [answers, text].filter((part) => part).join("\n\n");
  });
}

function promptQuestions(deps: DebuggerDeps, project: Project | null, data: PyDict, settings: PyDict, question: PyDict): string {
  const parts = msg(deps, "work_mode.debugger.question_prompt", { question: question["tekst"] as string, state: stateSummary(deps, project, data, settings) }).split("\n");
  if (project !== null && existsSync(project.history)) parts.push("", msg(deps, "work_mode.debugger.question_history", { path: project.history }));
  parts.push("", msg(deps, "work_mode.debugger.question_json"));
  return parts.join("\n");
}

function answerOnQuestion(deps: DebuggerDeps, store: MailboxStore, session: string, project: Project | null, settings: PyDict, config: PyDict, question: PyDict): void {
  const data = loadMailbox(store, mailboxKey(session));
  const prompt = promptQuestions(deps, project, data, settings, question);
  let text: string;
  try {
    const override = deps.env["DANACO_DEBUG_PROGRAM"];
    let output: RunOutput;
    if (override) {
      const result = runProcess([override, pyStr(settings["model"])], { input: Buffer.from(prompt, "utf-8"), env: deps.env, timeoutSeconds: config["czas_pytania_s"] as number });
      output = { returncode: result.returncode, stdout: decodeText(result.stdoutBytes), stderr: decodeText(result.stderrBytes) };
    } else {
      const profile = pyTruthy(config["miejsce"]) ? config["miejsce"] : dictValue(config["miejsca"])[deps.account()];
      output = deps.gatewayRun(profile as string, pyStr(settings["model"]), prompt, pyNumber(config["czas_pytania_s"]), config, {
        arguments: debuggerArguments(true), cwd: project && isDirectory(project.tree) ? project.tree : null,
      });
    }
    try {
      const answer = extractJson(deps.evidence, output.stdout);
      text = pythonStrip(pyStr(pyTruthy(answer["odpowiedz"]) ? answer["odpowiedz"] : ""));
    } catch (failure) {
      if (!isValueErrorKind(failure)) throw failure;
      text = "";
    }
    if (!text) {
      const envelope = resultEnvelope(output.stdout) ?? {};
      text = pythonStrip(pyStr(pyTruthy(envelope["result"]) ? envelope["result"] : output.stdout));
    }
    text = text || msg(deps, "work_mode.debugger.no_answer");
  } catch (failure) {
    text = msg(deps, "work_mode.debugger.answer_failed", { error: shorten(pythonErrorText(failure), 160) });
  }
  change(deps, store, mailboxKey(session), (fresh) => {
    for (const entry of fresh["pytania"] as PyDict[]) if (entry["id"] === question["id"]) setKey(entry, "odpowiedz", text);
  });
}

/** Wątek odpowiadający na pytania Danaco Official, dopóki debuger pracuje. */
function threadQuestions(deps: DebuggerDeps, store: DebugStateStore, session: string, project: Project | null, config: PyDict, stopped: () => boolean, wait: (seconds: number) => void): void {
  while (!stopped()) {
    try {
      const state = store.load(session);
      const settings = pyTruthy(state["debug"]) ? dictValue(state["debug"]) : {};
      const question = (loadMailbox(store, mailboxKey(session))["pytania"] as PyDict[]).find((entry) => !pyTruthy(entry["odpowiedz"]));
      if (question) {
        answerOnQuestion(deps, store, session, project, settings, config, question);
        continue;
      }
    } catch {
      // Wątek pytań nie zatrzymuje debugowania.
    }
    wait(pyNumber(config["odpytywanie_s"]));
  }
}

function countLines(data: Buffer): number {
  let count = 0;
  let start = 0;
  for (let index = 0; index < data.length; index++) {
    const byte = data[index];
    if (byte === 0x0a || byte === 0x0d) {
      count++;
      if (byte === 0x0d && data[index + 1] === 0x0a) index++;
      start = index + 1;
    }
  }
  return start < data.length ? count + 1 : count;
}

/** Przebieg modelu dla jednego pliku z kontrolą pełnego przeczytania; zwraca wpis stanu pliku. */
function processFile(deps: DebuggerDeps, settings: PyDict, config: PyDict, project: Project, path: string): PyDict {
  const source = joinPath(project.tree, path);
  if (!existsSync(source)) {
    makeDirectories(dirname(source), 0o777);
    copyFileSync(joinPath(project.root, path), source);
  }
  const before = fileHash(source);
  const lines = countLines(readFileSync(source));
  let missing: [number, number][] | null = null;
  let answer: PyDict = {};
  let complete = lines === 0;
  for (let attempt = 0; attempt < (complete ? 0 : pyNumber(config["proby_pliku"])); attempt++) {
    const result = runRun(deps, settings, config, project, promptFile(deps, path, lines, pyStr(Object.hasOwn(settings, "uwagi") ? settings["uwagi"] : ""), missing));
    const events = runEvents(result.stdout);
    const envelope = resultEnvelope(result.stdout) ?? {};
    if (result.returncode !== 0 && Object.keys(envelope).length === 0) {
      throw new PythonRuntimeError(msg(deps, "work_mode.debugger.run_exit", { code: result.returncode, output: headCodePoints(pythonStrip(result.stderr || result.stdout), 200) }));
    }
    missing = missingRanges(coverage(events, project.tree, path, lines), lines);
    const found = agentAnswer(deps, events);
    answer = Object.keys(found).length > 0 ? found : answer;
    if (missing.length === 0) {
      complete = true;
      break;
    }
  }
  const defects = (pyTruthy(answer["usterki"]) ? (answer["usterki"] as PyValue[]) : []).filter((entry): entry is PyDict => isPyDict(entry));
  const commits = approveChanges(deps, project, path, defects, before);
  const after = fileHash(source);
  const entry: PyDict = {
    przeczytany: nowIso(deps), hash: after, hash_przed: before, wynik: complete ? (commits.length > 0 ? "poprawiony" : "ok") : "niepelny", wiersze: lines, usterki: defects.slice(0, 20),
    commity: commits.map((commit) => commit["commit"] as string),
  };
  if (!complete) setKey(entry, "brakujace", (missing ?? []).map(([from, to]) => `${String(from)}-${String(to)}`).slice(0, 10));
  setKey(entry, "_commity", commits);
  return entry;
}

/** Zdejmuje flagę debugera w podpisanym stanie sesji: praca skończona albo wyłączona. */
function finish(deps: DebuggerDeps, store: DebugStateStore, session: string, reason: string): void {
  store.lock(() => {
    const state = store.load(session);
    const debug = dictValue(requireKey(state, "debug"), "__setitem__");
    setKey(debug, "wlaczony", false);
    setKey(debug, "wylaczony", teraz(deps.clock));
    store.save(state, { zdarzenie: "debug-koniec", powod: reason });
  });
}

/**
 * Funkcja dotyczy: proces debugera w tle: kolejka plików, przebieg modelu, kontrola pokrycia, commit, zgłoszenie i
 * stan. Kończy po ostatnim pliku albo po pliku, przy którym wyłączono debuger.
 */
function loop(deps: DebuggerDeps, event: PyDict, client: number | null, store: DebugStateStore, session: string, diagnostics: (text: string) => void = () => undefined): number {
  const config = configuration(deps);
  const settings = dictValue(requireKey(store.load(session), "debug"), "__getitem__");
  const rootValue = pyTruthy(settings["repo"]) ? (settings["repo"] as string) : rootRepo(deps.env, pyStr(pyTruthy(event["cwd"]) ? event["cwd"] : ""));
  if (!rootValue) {
    mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.not_git"));
    finish(deps, store, session, "brak repozytorium");
    return 0;
  }
  const project = new Project(deps, rootValue, config);
  let stopFlag = false;
  let thread: QuestionThread | null = null;
  try {
    project.prepareDirectory();
    const failure = project.lock(() => project.prepareTree());
    if (failure) {
      mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.not_started", { error: failure }));
      finish(deps, store, session, failure);
      return 0;
    }
    thread = deps.startThread((stopped, wait) => threadQuestions(deps, store, session, project, config, () => stopFlag || stopped(), wait));
    const [fresh, changed] = project.queue(pyTruthy(settings["zakres"]) ? (settings["zakres"] as string[]) : []);
    const queue = [...fresh, ...changed];
    project.lock(() => {
      const state = project.load();
      (state["przebiegi"] as PyValue[]).push({ od: nowIso(deps), do: null, model: (settings["model_nazwa"] ?? null) as PyValue, zakres: (settings["zakres"] ?? null) as PyValue, przeczytane: 0, poprawione: 0 });
      project.save(state);
    });
    mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.start", { count: queue.length, changed: changed.length, branch: project.branch, tree: project.tree }));
    let read = 0;
    let fixed = 0;
    let interrupted = false;
    for (const [index, path] of queue.entries()) {
      if (client && !existsSync(`/proc/${String(client)}`)) {
        diagnostics("debuger konczy: klient zniknal");
        return 0;
      }
      if (!pyTruthy(dictValue(requireKey(store.load(session), "debug"), "__getitem__")["wlaczony"])) {
        mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.stopped", { read, left: queue.length - index }));
        interrupted = true;
        break;
      }
      change(deps, store, mailboxKey(session), (box) => {
        setKey(box, "biezacy", path);
        setKey(box, "w_kolejce", queue.length - index);
      });
      let entry: PyDict | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          entry = processFile(deps, settings, config, project, path);
          break;
        } catch (failure) {
          diagnostics(`debuger: ${path}: ${pythonErrorText(failure)}`);
          if (attempt === 1) mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.file_failed", { file: path, error: shorten(pythonErrorText(failure), 140) }));
          else deps.sleep(Math.min(pyNumber(config["ponowienie_po_bledzie_s"]), deps.env["DANACO_DEBUG_PROGRAM"] ? 5 : 120));
        }
      }
      if (entry === null) continue;
      const commits = (Object.hasOwn(entry, "_commity") ? entry["_commity"] : []) as PyDict[];
      delete entry["_commity"];
      project.lock(() => {
        const state = project.load();
        const files = state["pliki"] as PyDict;
        setKey(files, path, entry as PyDict);
        for (const commit of commits) {
          if (!Object.hasOwn(files, commit["plik"] as string)) {
            setKey(files, commit["plik"] as string, { przeczytany: nowIso(deps), hash: fileHash(joinPath(project.tree, commit["plik"] as string)), wynik: "poprawiony", commity: [commit["commit"] as string], usterki: [] });
          }
        }
        read += 1;
        fixed += commits.length > 0 ? 1 : 0;
        const runs = state["przebiegi"] as PyDict[];
        setKey(runs[runs.length - 1] as PyDict, "przeczytane", read);
        setKey(runs[runs.length - 1] as PyDict, "poprawione", fixed);
        project.save(state);
      });
      for (const commit of commits) {
        const line = msg(deps, "work_mode.debugger.commit_line", { file: commit["plik"] as string, issue: commit["opis"] as string, commit: commit["commit"] as string, branch: project.branch });
        project.appendHistories(`- ${hourText(deps)} — ${line}`);
        mailboxAppend(deps, store, session, line, textReports(deps, project, commit));
      }
      if (entry["wynik"] === "niepelny") mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.incomplete", { file: path, missing: ((entry["brakujace"] ?? []) as string[]).join(", ") }));
      if (read % pyNumber(config["co_ile_raport"]) === 0) {
        const text = msg(deps, "work_mode.debugger.summary", { read, total: queue.length, fixed });
        project.appendHistories(`- ${hourText(deps)} — ${msg(deps, "work_mode.debugger.summary_prefix")}${text}`);
        mailboxAppend(deps, store, session, msg(deps, "work_mode.debugger.summary_prefix") + text);
      }
    }
    if (!interrupted) {
      const end = msg(deps, "work_mode.debugger.finished", { read, fixed, path: project.history });
      project.appendHistories(`- ${hourText(deps)} — ${end}`);
      mailboxAppend(deps, store, session, end);
    }
    project.lock(() => {
      const state = project.load();
      const runs = state["przebiegi"] as PyDict[];
      if (runs.length > 0) setKey(runs[runs.length - 1] as PyDict, "do", nowIso(deps));
      project.save(state);
    });
    change(deps, store, mailboxKey(session), (box) => setKey(box, "biezacy", ""));
    finish(deps, store, session, "koniec pracy");
    return 0;
  } finally {
    stopFlag = true;
    thread?.stop();
    thread?.join(5000);
  }
}

export {
  NAME, SIGNATURE, DEFAULT_CONFIGURATION, README_HISTORY, Project, configuration, parseArgument, settingsDescription, git, rootRepo, directoryDebugging, addExclusion, isCodeFile,
  textAndReasonable, inScope, filesList, fileHash, promptFile, debuggerArguments, runEvents, coverage, missingRanges, agentAnswer, runRun, approveChanges, mailboxKey, mailboxAppend, textReports,
  atTool, enable, stateSummary, summary, promptQuestions, answerOnQuestion, threadQuestions, processFile, finish, loop,
};
export type { DebuggerDeps, DebugStateStore, QuestionThread, GitResult, ProjectDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
