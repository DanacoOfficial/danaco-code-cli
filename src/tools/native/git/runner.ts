// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/runner (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia warstwę wywołań programu git przez mechanizm
//   uruchamiania procesów kontekstu narzędzia, bez powłoki, z limitem czasu i konfiguracją
//   wyłączającą wykonywanie kodu z repozytorium przy odczycie. Ustala położenie repozytorium,
//   rozwiązuje ścieżki i rewizje oraz raportuje stan bieżącej gałęzi i operacji w toku.
// Zależności: operacje synchroniczne systemu plików z modułu `node:fs`, procedury modułu
//   `node:path`, typ błędu `ToolError` oraz typy kontekstu z sektora rdzenia narzędzi,
//   a także moduły `policy` i `settings` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve as resolvePath } from "node:path";
import { ToolError } from "../core/index.ts";
import type { EnvSource, SpawnRequest, ToolContext } from "../core/index.ts";
import { isSensitive } from "./policy.ts";
import { readGitSettings } from "./settings.ts";
import type { GitSettings } from "./settings.ts";

/** Tryb wywołania: odczyt (bez haków, filtrów i blokad), zapis (pełna konfiguracja repozytorium), operacja wewnętrzna (zapis bez haków i filtrów). */
type Mode = "read" | "write" | "plumbing";

/** Opcje pojedynczego wywołania git: tryb, dopuszczenie kodu błędu, wejście standardowe, zmienne środowiska i limit czasu. */
interface RunOptions {
  mode?: Mode;
  allowFailure?: boolean;
  stdin?: string;
  env?: EnvSource;
  timeoutMs?: number;
}

/** Wynik zakończonego polecenia git: kod wyjścia oraz treść standardowego wyjścia i wyjścia błędów. */
interface Completed {
  code: number;
  stdout: string;
  stderr: string;
}

/** Wzorzec dopuszczalnej nazwy rewizji przekazywanej do programu git. */
const REVISION = /^[A-Za-z0-9_./~^@{}+,-]+$/;
const BASE_CONFIG = ["core.quotepath=off", "color.ui=never", "core.fsmonitor=false"];
const SAFE_CONFIG = ["core.hooksPath=/dev/null", "core.untrackedCache=false"];
const BASE_ENV: EnvSource = { LC_ALL: "C.UTF-8", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_PAGER: "cat" };
const READ_ENV: EnvSource = { GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1" };
/** Opcje polecenia git zapewniające różnicę bez kolorów, zewnętrznych programów różnicujących i konwersji tekstowych. */
const DIFF_FLAGS = ["--no-color", "--no-ext-diff", "--no-textconv"];
const ERROR_MAX_CHARS = 400;
const OPERATIONS: ReadonlyArray<readonly [string, string]> = [
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["BISECT_LOG", "bisect"],
];

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

const FACTS_LISTING = ["config", "-z", "--get-regexp", "^(filter\\..*|include\\.path|includeif\\..*|core\\.worktree|core\\.bare)$"];
const LOCATION_VARIABLES = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_CEILING_DIRECTORIES"];
const FACTS_MAX = 64;

/** Ustalenia z konfiguracji git potrzebne przed odczytem: ustawienia zerujące filtry i cechy wyłączające drogę bez procesu. */
interface ConfigFacts {
  filters: string[];
  /** Konfiguracja dołącza inne pliki, więc znacznik plików nie wykrywa każdej zmiany. */
  includes: boolean;
  /** Repozytorium ma katalog roboczy poza miejscem katalogu `.git` albo nie ma go wcale. */
  relocated: boolean;
}

interface Located {
  root: string;
  gitDirectory: string;
}

/** Ustalenia zapamiętane między wywołaniami; klucz to katalog git, ważność wyznacza znacznik plików konfiguracji. */
const knownFacts = new Map<string, { stamp: string; facts: ConfigFacts }>();

/** Czyta wykaz `config -z`: wpisy rozdzielone znakiem zerowym, klucz od wartości oddziela koniec wiersza. */
function configFacts(listing: string): ConfigFacts {
  const facts: ConfigFacts = { filters: [], includes: false, relocated: false };
  for (const entry of listing.split("\0")) {
    const cut = entry.indexOf("\n");
    const key = cut < 0 ? entry : entry.slice(0, cut);
    const value = cut < 0 ? "" : entry.slice(cut + 1);
    const driver = /^filter\.(.+)\.[a-z]+$/.exec(key)?.[1];
    if (driver !== undefined) addFilter(facts.filters, driver);
    else if (key.startsWith("include")) facts.includes = true;
    else if (key === "core.worktree" || (key === "core.bare" && value === "true")) facts.relocated = true;
  }
  return facts;
}

function addFilter(entries: string[], driver: string): void {
  for (const variable of ["clean", "smudge", "process", "required"]) {
    const entry = "filter." + driver + "." + variable + "=" + (variable === "required" ? "false" : "");
    if (!entries.includes(entry)) entries.push(entry);
  }
}

function fileStamp(path: string): string {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat === undefined ? "-" : String(stat.mtimeMs) + ":" + String(stat.ctimeMs) + ":" + String(stat.size) + ":" + String(stat.ino);
}

/** Katalog wspólny repozytorium: dla dodatkowego drzewa roboczego wskazuje go plik `commondir`. */
function commonDirectory(gitDirectory: string): string {
  try {
    return resolvePath(gitDirectory, readFileSync(join(gitDirectory, "commondir"), "utf8").trim());
  } catch {
    return gitDirectory;
  }
}

/** Znacznik plików konfiguracji repozytorium i konta; pusty napis, gdy konfigurację zmieniają zmienne środowiska. */
function configStamp(gitDirectory: string, env: EnvSource): string {
  if (Object.keys(env).some((name) => name.startsWith("GIT_CONFIG") && name !== "GIT_CONFIG_NOSYSTEM")) return "";
  const home = env["HOME"] ?? "";
  const user = env["XDG_CONFIG_HOME"] ?? (home === "" ? "" : join(home, ".config"));
  const files = [join(gitDirectory, "config"), join(gitDirectory, "config.worktree"), join(commonDirectory(gitDirectory), "config"), home === "" ? "" : join(home, ".gitconfig"), user === "" ? "" : join(user, "git", "config")];
  return [home, user, ...files.map((path) => (path === "" ? "-" : fileStamp(path)))].join("|");
}

function gitDirectoryAt(level: string): string | null {
  const marker = join(level, ".git");
  const stat = statSync(marker, { throwIfNoEntry: false });
  if (stat === undefined) return null;
  if (stat.isDirectory()) return marker;
  const target = /^gitdir: (.+)$/m.exec(readFileSync(marker, "utf8"))?.[1]?.trim();
  return target === undefined ? "" : resolvePath(level, target);
}

/** Odszukuje repozytorium bez procesu git: pierwszy katalog w górę zawierający `.git`; `null` oddaje decyzję programowi git. */
function locateRepository(directory: string, env: EnvSource): Located | null {
  if (LOCATION_VARIABLES.some((name) => (env[name] ?? "") !== "")) return null;
  if (directory.split("/").includes(".git")) return null;
  for (let level = directory; ; level = dirname(level)) {
    const gitDirectory = gitDirectoryAt(level);
    if (gitDirectory !== null) return gitDirectory !== "" && existsSync(join(gitDirectory, "HEAD")) ? { root: level, gitDirectory } : null;
    if (dirname(level) === level) return null;
  }
}

function rememberFacts(gitDirectory: string, stamp: string, facts: ConfigFacts): void {
  if (stamp === "" || facts.includes) return;
  if (knownFacts.size >= FACTS_MAX) knownFacts.delete(knownFacts.keys().next().value ?? "");
  knownFacts.set(gitDirectory, { stamp, facts });
}

/** Warstwa wywołań git przez `context.spawn`: bez powłoki, z limitem czasu i konfiguracją wyłączającą wykonywanie kodu z repozytorium przy odczycie. */
class Git {
  readonly context: ToolContext;
  readonly settings: GitSettings;
  readonly #filters = new Map<string, string[]>();
  readonly #directories = new Map<string, string>();

  /** Tworzy warstwę wywołań dla kontekstu narzędzia i wczytuje ustawienia Operatora programu. */
  constructor(context: ToolContext) {
    this.context = context;
    this.settings = readGitSettings(context.env);
  }

  async #spawn(root: string, config: string[], args: string[], options: RunOptions): Promise<Completed> {
    const mode = options.mode ?? "read";
    const request: SpawnRequest = {
      argv: ["git", ...config.flatMap((item) => ["-c", item]), ...args],
      cwd: root,
      env: { ...BASE_ENV, ...(mode === "read" ? READ_ENV : {}), ...options.env },
      timeoutMs: options.timeoutMs ?? this.settings.timeoutMs,
      captureChars: this.settings.captureChars,
    };
    if (options.stdin !== undefined) request.stdin = options.stdin;
    const outcome = await this.context.spawn(request);
    if (outcome.timedOut) throw new ToolError("timeout", "Polecenie git przekroczyło limit " + String(Math.round((request.timeoutMs ?? 0) / 1000)) + " s.");
    if (outcome.stopped) throw new ToolError("stopped", "Zadanie zatrzymane przed zakończeniem polecenia git.");
    const stdout = outcome.stdoutChars > outcome.stdout.length ? readFileSync(outcome.stdoutPath, "utf8") : outcome.stdout;
    return { code: outcome.exitCode ?? -1, stdout, stderr: outcome.stderr };
  }

  async #readFacts(directory: string): Promise<ConfigFacts> {
    return configFacts((await this.#spawn(directory, [...BASE_CONFIG, ...SAFE_CONFIG], FACTS_LISTING, {})).stdout);
  }

  /** Ustawienia zerujące sterowniki filtrów z konfiguracji repozytorium, aby odczyt nie uruchamiał obcych programów. */
  async #filterOverrides(root: string): Promise<string[]> {
    const known = this.#filters.get(root);
    if (known !== undefined) return known;
    const names = (await this.#readFacts(root)).filters;
    this.#filters.set(root, names);
    return names;
  }

  #adopt(op: string, located: Located, facts: ConfigFacts): string {
    const root = this.context.guard.check(op, located.root, this.context.cwd);
    this.#directories.set(root, located.gitDirectory);
    this.#filters.set(root, facts.filters);
    return root;
  }

  /** Droga bez procesu ustalającego położenie: katalog `.git` z dysku, filtry z pamięci albo z jednego odczytu konfiguracji. */
  async #resolveLocal(op: string, directory: string): Promise<string | null> {
    const located = locateRepository(directory, this.context.env);
    if (located === null) return null;
    const stamp = configStamp(located.gitDirectory, this.context.env);
    const known = knownFacts.get(located.gitDirectory);
    if (known !== undefined && stamp !== "" && known.stamp === stamp) return this.#adopt(op, located, known.facts);
    const facts = await this.#readFacts(located.root);
    if (facts.relocated) return null;
    rememberFacts(located.gitDirectory, stamp, facts);
    return this.#adopt(op, located, facts);
  }

  /** Wykonuje polecenie git w trybie odczytu, zapisu albo operacji wewnętrznej i zwraca pełny wynik bez zgłaszania błędu dla kodu różnego od zera. */
  async exec(root: string, args: string[], options: RunOptions = {}): Promise<Completed> {
    const safe = (options.mode ?? "read") !== "write";
    const config = safe ? [...BASE_CONFIG, ...SAFE_CONFIG, ...(await this.#filterOverrides(root))] : BASE_CONFIG;
    return this.#spawn(root, config, args, options);
  }

  /** Wykonuje `git <args>` i zwraca stdout; kod różny od zera bez `allowFailure` jest błędem `git_failed`. */
  async run(root: string, args: string[], options: RunOptions = {}): Promise<string> {
    const done = await this.exec(root, args, options);
    if (done.code !== 0 && options.allowFailure !== true) {
      const message = (done.stderr.trim() || done.stdout.trim() || "git zakończył się kodem " + String(done.code)).slice(0, ERROR_MAX_CHARS);
      throw new ToolError("git_failed", message);
    }
    return done.stdout;
  }

  /** Katalog główny repozytorium zawierającego wskazaną ścieżkę; ścieżki chronione odrzuca strażnica. */
  async resolve(repo: unknown, op = "read"): Promise<string> {
    const cwd = this.context.cwd;
    const real = this.context.guard.check(op, typeof repo === "string" && repo !== "" ? repo : cwd, cwd);
    const directory = isDirectory(real) ? real : dirname(real);
    if (!isDirectory(directory)) throw new ToolError("not_found", "Katalog nie istnieje: " + directory + ".");
    const local = await this.#resolveLocal(op, directory);
    if (local !== null) return local;
    const [located, facts] = await Promise.all([
      this.#spawn(directory, [...BASE_CONFIG, ...SAFE_CONFIG], ["rev-parse", "--show-toplevel", "--absolute-git-dir"], {}),
      this.#readFacts(directory),
    ]);
    const [top = "", gitDirectory = ""] = located.stdout.split("\n");
    if (located.code !== 0 || top === "") throw new ToolError("not_found", "Brak repozytorium git w: " + directory + ".", "Wskaż w polu repo katalog repozytorium.");
    return this.#adopt(op, { root: top, gitDirectory }, facts);
  }

  /** Bezwzględna ścieżka katalogu danych repozytorium; wartość jest zapamiętywana między wywołaniami. */
  async gitDirectory(root: string): Promise<string> {
    const known = this.#directories.get(root);
    if (known !== undefined && known !== "") return known;
    const found = (await this.run(root, ["rev-parse", "--absolute-git-dir"])).trim();
    this.#directories.set(root, found);
    return found;
  }

  /** Ścieżki względem korzenia repozytorium po kontroli strażnicy; ścieżka spoza repozytorium jest odrzucana. */
  relativePaths(root: string, paths: readonly string[], op = "read"): string[] {
    return paths.map((item) => {
      const real = this.context.guard.check(op, item, root);
      const inside = relative(root, real);
      if (inside.startsWith("..") || isAbsolute(inside)) throw new ToolError("invalid_argument", "Ścieżka leży poza repozytorium: " + item + ".");
      return inside === "" ? "." : inside;
    });
  }

  /** Wzorce pathspec traktowane dosłownie względem korzenia repozytorium. */
  specs(paths: readonly string[]): string[] {
    return paths.map((path) => (path === "." ? ":(top)" : ":(top,literal)" + path));
  }

  excludeSpecs(paths: readonly string[]): string[] {
    return paths.map((path) => ":(exclude,top,literal)" + path);
  }

  /** Czy plik jest ukryty polityką: ścieżka chroniona strażnicą albo plik z poświadczeniami. */
  isHidden(root: string, path: string): boolean {
    return isSensitive(path) || this.context.guard.isProtected(join(root, path), root);
  }

  /** Sprawdza składnię nazwy rewizji i zwraca ją przyciętą; nazwa pusta, zaczynająca się od myślnika albo o niedozwolonych znakach jest odrzucana. */
  revision(value: string, field = "rev"): string {
    const name = value.trim();
    if (name === "" || name.startsWith("-") || !REVISION.test(name)) throw new ToolError("invalid_argument", "Pole " + field + " zawiera niedozwoloną rewizję: " + JSON.stringify(value) + ".");
    return name;
  }

  /** Pełny skrót rewizji; obiekt inny niż rewizja i nazwa nieznana są odrzucane. */
  async commitOf(root: string, value: string, field = "rev"): Promise<string> {
    const name = this.revision(value, field);
    const resolved = (await this.run(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", name + "^{commit}"], { allowFailure: true })).trim();
    if (resolved === "") throw new ToolError("invalid_argument", "Pole " + field + " nie wskazuje rewizji: " + JSON.stringify(value) + ".");
    return resolved;
  }

  /** Sprawdza poprawność nazwy gałęzi wobec reguł git i zwraca ją przyciętą; nazwa niepoprawna jest odrzucana. */
  async branchName(root: string, value: string, field = "name"): Promise<string> {
    const name = value.trim();
    if (name === "" || name.startsWith("-")) throw new ToolError("invalid_argument", "Pole " + field + " zawiera niedozwoloną nazwę gałęzi: " + JSON.stringify(value) + ".");
    const checked = await this.exec(root, ["check-ref-format", "--branch", name]);
    if (checked.code !== 0) throw new ToolError("invalid_argument", "Pole " + field + " zawiera niedozwoloną nazwę gałęzi: " + JSON.stringify(value) + ".");
    return name;
  }

  /** Nazwa gałęzi bieżącej albo pusty napis przy odłączonym HEAD. */
  async headBranch(root: string): Promise<string> {
    return (await this.run(root, ["symbolic-ref", "--quiet", "--short", "HEAD"], { allowFailure: true })).trim();
  }

  /** Skrót rewizji HEAD albo pusty napis w repozytorium bez rewizji. */
  async head(root: string): Promise<string> {
    return (await this.run(root, ["rev-parse", "--verify", "--quiet", "HEAD"], { allowFailure: true })).trim();
  }

  /** Nazwa operacji w toku (rebase, merge, cherry-pick, revert, bisect) albo pusty napis. */
  async operation(root: string): Promise<string> {
    const directory = await this.gitDirectory(root);
    return OPERATIONS.find(([marker]) => existsSync(join(directory, marker)))?.[1] ?? "";
  }
}

export { Git, DIFF_FLAGS, REVISION };
export type { Mode, RunOptions, Completed };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
