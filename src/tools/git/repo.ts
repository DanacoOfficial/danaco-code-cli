// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wywołań git podsystemu. Odpowiada za uruchamianie `git` bez powłoki we własnej grupie
// procesów z limitem czasu, rozpoznanie repozytorium, kontrolę ścieżek względem korzenia
// oraz walidację rewizji i nazw gałęzi.

import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { ToolError } from "../tool.ts";
import type { Clock } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { checkPath, isProtected, mask, relativeInside } from "./guard.ts";
import type { GitSettings } from "./settings.ts";

// --- Wynik procesu i opcje wywołania ---
/** Wynik zakończonego procesu git: kod wyjścia oraz pełne stdout i stderr jako tekst. */
interface Completed {
  code: number;
  stdout: string;
  stderr: string;
}

/** Opcje wywołania `run`: dane na stdin, tryb zapisu i zgoda na niezerowy kod wyjścia. */
interface RunOptions {
  stdin?: string;
  readonly?: boolean;
  allowFailure?: boolean;
}

/** Wzorzec dopuszczalnej nazwy rewizji: bez opcji, białych znaków i dwukropka. */
const REVISION = /^[A-Za-z0-9_./~^@{}+,-]+$/;

/** Komunikat git dla repozytorium bez rewizji; GitLog traktuje go jak pustą historię. */
const EMPTY_HISTORY = "does not have any commits yet";

/** Zmienne hosta przekazywane procesowi git; pozostałe (poza `LC_*`) są pomijane. */
const COMMAND_NAMES = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "LC_ALL", "TERM", "TZ", "TMPDIR", "SHELL", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"];
/** Przedrostki nazw zmiennych przekazywanych procesowi git. */
const COMMAND_PREFIXES = ["LC_"];
/** Fragmenty nazw zmiennych niosących poświadczenie; takie zmienne nie trafiają do procesu. */
const BLOCKED_FRAGMENTS = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY", "AUTH"];
/** Ścieżka programu git, gdy nie ma go w katalogach zmiennej PATH. */
const FALLBACK_EXECUTABLE = "/usr/bin/git";

// --- Środowisko i program ---
/** Czy zmienna hosta trafia do procesu git: nazwa z listy albo `LC_*`, bez poświadczeń. */
function commandAllowed(name: string): boolean {
  const upper = name.toUpperCase();
  if (BLOCKED_FRAGMENTS.some((fragment) => upper.includes(fragment))) return false;
  return COMMAND_NAMES.includes(name) || COMMAND_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** Szuka programu git w katalogach zmiennej PATH przekazanego środowiska. */
function findExecutable(env: EnvSource): string {
  for (const directory of (env["PATH"] ?? "").split(":")) {
    if (directory.length === 0) continue;
    const candidate = join(directory, "git");
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      continue;
    }
  }
  return FALLBACK_EXECUTABLE;
}

// --- Uruchamianie git ---
/**
 * Warstwa wywołań git. Każde polecenie dostaje ustawienia `-c` wyłączające wykonywanie kodu
 * z konfiguracji repozytorium (fsmonitor, haki, filtry przy odczycie), środowisko bez pytań
 * o hasło i edytora oraz limit czasu, po którym cała grupa procesów dostaje SIGKILL.
 */
class GitRunner {
  readonly #settings: GitSettings;
  readonly #clock: Clock;
  readonly #env: EnvSource;
  readonly #executable: string;

  constructor(settings: GitSettings, clock: Clock, env: EnvSource, executable = findExecutable(env)) {
    this.#settings = settings;
    this.#clock = clock;
    this.#env = env;
    this.#executable = executable;
  }

  /** Ustawienia podsystemu, z których korzysta warstwa polityki i narzędzia. */
  get settings(): GitSettings {
    return this.#settings;
  }

  /** Środowisko procesu git; odczyt dodaje blokadę zapisu, konfiguracji systemowej i atrybutów. */
  environment(readonly = true): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.#env)) if (value !== undefined && commandAllowed(key)) result[key] = value;
    Object.assign(result, { LC_ALL: "C.UTF-8", GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_PAGER: "cat" });
    if (readonly) Object.assign(result, { GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1" });
    return result;
  }

  /** Argumenty git; odczyt dodaje wyłączenie haków, pamięci nieśledzonych i filtrów. */
  command(args: string[], readonly = true, overrides: string[] = []): string[] {
    const settings = ["core.quotepath=off", "color.ui=never", "core.fsmonitor=false"];
    if (readonly) settings.push("core.hooksPath=/dev/null", "core.untrackedCache=false", ...overrides);
    return [this.#executable, ...settings.flatMap((item) => ["-c", item]), ...args];
  }

  /** Uruchamia proces, zbiera wyjście i pilnuje limitu czasu; po limicie zabija grupę procesów. */
  #execute(root: string, full: string[], stdin: string | undefined, readonly: boolean): Promise<Completed> {
    const limitMs = this.#settings.timeoutS * 1000;
    return new Promise((resolvePromise, reject) => {
      let child;
      try {
        child = spawn(full[0]!, full.slice(1), { cwd: root, env: this.environment(readonly), stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"], detached: true });
      } catch (failure) {
        reject(new ToolError("not_found", "cannot start git: " + (failure instanceof Error ? failure.message : String(failure))));
        return;
      }
      const out: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let timedOut = false;
      let settled = false;
      const cancel = this.#clock.setTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
        this.#clock.setTimeout(() => {
          if (!settled) finish(-1);
        }, this.#settings.killGraceMs);
      }, limitMs);
      const finish = (code: number): void => {
        if (settled) return;
        settled = true;
        cancel();
        if (timedOut) {
          reject(new ToolError("timeout", "git command exceeded the limit of " + this.#settings.timeoutS + " s"));
          return;
        }
        resolvePromise({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(errChunks).toString("utf8") });
      };
      child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => errChunks.push(chunk));
      child.on("error", (failure: NodeJS.ErrnoException) => {
        settled = true;
        cancel();
        reject(new ToolError("not_found", "cannot start git: " + (failure.message || String(failure))));
      });
      child.on("close", (code) => finish(code ?? -1));
      if (stdin !== undefined && child.stdin) {
        child.stdin.on("error", () => {});
        child.stdin.end(stdin);
      }
    });
  }

  /** Ustawienia `-c` zerujące polecenia filtrów `filter.<nazwa>.{clean,smudge,process}`. */
  async filterOverrides(root: string): Promise<string[]> {
    const done = await this.#execute(root, this.command(["config", "--name-only", "--get-regexp", "^filter\\."], false), undefined, false);
    const names: string[] = [];
    for (const line of done.stdout.split("\n")) {
      if (!line.startsWith("filter.")) continue;
      const rest = line.slice("filter.".length);
      const dot = rest.lastIndexOf(".");
      if (dot <= 0) continue;
      const driver = rest.slice(0, dot);
      const variable = rest.slice(dot + 1);
      if (["clean", "smudge", "process", "required"].includes(variable)) {
        const entry = "filter." + driver + "." + variable + "=" + (variable === "required" ? "false" : "");
        if (!names.includes(entry)) names.push(entry);
      }
    }
    return names;
  }

  /**
   * Wykonuje `git <args>` w `root` i zwraca stdout. Niezerowy kod bez `allowFailure` to błąd
   * `invalid_argument` z zamaskowanym komunikatem uciętym do limitu znaków.
   */
  async run(root: string, args: string[], options: RunOptions = {}): Promise<string> {
    const readonly = options.readonly ?? true;
    const overrides = readonly ? await this.filterOverrides(root) : [];
    const done = await this.#execute(root, this.command(args, readonly, overrides), options.stdin, readonly);
    if (done.code !== 0 && !options.allowFailure) {
      const message = mask((done.stderr || done.stdout).trim()) || "git exited with code " + done.code;
      throw new ToolError("invalid_argument", message.slice(0, this.#settings.errorMessageMaxChars));
    }
    return done.stdout;
  }

  // --- Repozytorium, ścieżki, rewizje ---
  /**
   * Katalog główny repozytorium zawierającego `path` (domyślnie `cwd`); ścieżki chronione są
   * odrzucane, katalog nieistniejący i brak repozytorium dają `not_found`.
   */
  async resolve(path: string | undefined, cwd: string, op = "read", tool = ""): Promise<string> {
    const real = checkPath(op, path ?? cwd, cwd, this.#settings, tool);
    const directory = existsSync(real) && statSync(real).isDirectory() ? real : dirname(real);
    if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new ToolError("not_found", "directory does not exist: " + directory);
    const top = (await this.run(directory, ["rev-parse", "--show-toplevel"], { allowFailure: true })).trim();
    if (!top) throw new ToolError("not_found", "not a git repository: " + directory, "Point the repo field at a git repository directory.");
    return checkPath(op, top, cwd, this.#settings, tool);
  }

  /** Ścieżki względem `root` po kontroli polityki; ścieżka poza repozytorium jest odrzucana. */
  relativePaths(root: string, paths: string[] | undefined, op = "read", tool = ""): string[] {
    const result: string[] = [];
    for (const item of paths ?? []) {
      const real = checkPath(op, item, root, this.#settings, tool);
      const inside = relativeInside(root, real);
      if (inside === undefined) throw new ToolError("invalid_argument", "path lies outside the repository: " + item);
      result.push(inside === "." ? "." : relative(root, real));
    }
    return result;
  }

  /** Poprawna nazwa rewizji: bez opcji, białych znaków i dwukropka wskazującego `rewizja:plik`. */
  revision(value: string, name = "rev"): string {
    const text = (value ?? "").trim();
    if (!text || text.startsWith("-") || !REVISION.test(text)) throw new ToolError("invalid_argument", "field " + name + " contains a disallowed revision: " + JSON.stringify(value));
    return text;
  }

  /** Pełny skrót rewizji (commit); blob, drzewo i nieznana nazwa są odrzucane. */
  async commitOf(root: string, value: string, name = "rev"): Promise<string> {
    const text = this.revision(value, name);
    const resolved = (await this.run(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", text + "^{commit}"], { allowFailure: true })).trim();
    if (!resolved) throw new ToolError("invalid_argument", "field " + name + " does not point at a commit: " + JSON.stringify(value));
    return resolved;
  }

  /**
   * Wykluczenia pathspec dla plików chronionych spośród wypisanych przez `listing` (polecenie
   * przyjmujące `--name-only`); zwraca wzorce `:(exclude,literal)…` i liczbę ukrytych plików.
   */
  async protectedPathspecs(root: string, listing: string[], paths: string[] = []): Promise<{ excluded: string[]; hidden: number }> {
    const output = await this.run(root, [...listing, "--name-only", "-z", "--no-renames", "--", ...paths]);
    const names = output.split("\0").filter((item) => item.length > 0);
    const hidden = names.filter((item) => isProtected(join(root, item), root, this.#settings));
    return { excluded: hidden.map((item) => ":(exclude,literal)" + item), hidden: hidden.length };
  }

  /** Nazwa gałęzi zgodna z `git check-ref-format --branch`; pusta albo z wiodącym `-` odpada. */
  async branchName(root: string, value: string): Promise<string> {
    const text = (value ?? "").trim();
    if (!text || text.startsWith("-")) throw new ToolError("invalid_argument", "disallowed branch name: " + JSON.stringify(value));
    await this.run(root, ["check-ref-format", "--branch", text]);
    return text;
  }

  /** Gałąź bieżąca według `rev-parse --abbrev-ref HEAD`; przy błędzie `HEAD`. */
  async currentBranch(root: string): Promise<string> {
    return (await this.run(root, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFailure: true })).trim() || "HEAD";
  }

  /** Gałąź wskazywana przez HEAD (także bez rewizji); pusty napis przy odłączonym HEAD. */
  async headBranch(root: string): Promise<string> {
    return (await this.run(root, ["symbolic-ref", "--quiet", "--short", "HEAD"], { allowFailure: true })).trim();
  }

  /** Bezwzględna ścieżka katalogu `.git` repozytorium. */
  async gitDirectory(root: string): Promise<string> {
    return (await this.run(root, ["rev-parse", "--absolute-git-dir"])).trim();
  }

  /** Nazwa trwającej operacji wieloetapowej (rebase, cherry-pick, revert) albo pusty napis. */
  async operationInProgress(root: string): Promise<string> {
    const directory = await this.gitDirectory(root);
    const markers: [string, string][] = [["rebase-merge", "rebase"], ["rebase-apply", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"]];
    for (const [name, label] of markers) if (existsSync(join(directory, name))) return label;
    return "";
  }
}

// --- Zabijanie grupy procesów ---
/** Wysyła SIGKILL do grupy procesów; gdy grupa nie istnieje, próbuje samego procesu. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      return;
    }
  }
}

export { GitRunner, killGroup, commandAllowed, findExecutable, EMPTY_HISTORY, REVISION };
export type { Completed, RunOptions };
