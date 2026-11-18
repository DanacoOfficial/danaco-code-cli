// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł trwałej sesji bash. Odpowiada za jeden długotrwały proces `bash --noprofile --norc` na
// sesję i nazwę powłoki: polecenie z `user.sh` jest wykonywane przez `source`, po nim powłoka
// zapisuje migawkę stanu i `result.json` oraz sygnał końca na deskryptorze 3.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { sleep } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { atomicWrite } from "./files.ts";
import { limitPrefix } from "./job.ts";
import type { Job, JobLimits } from "./job.ts";

// --- Nazwy powłok i zmienne pomijane w migawce ---
/** Dopuszczalna nazwa powłoki. */
const NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
/** Nazwa powłoki domyślnej. */
const DEFAULT_NAME = "main";
/** Zmienne powłoki pomijane w migawce (stan wewnętrzny bash i terminala). */
const SKIPPED_VARIABLES = [
  "BASH*", "EUID", "PPID", "UID", "SHELLOPTS", "BASHOPTS", "FUNCNAME", "GROUPS", "HISTCMD", "LINENO", "RANDOM", "SRANDOM", "SECONDS",
  "EPOCHREALTIME", "EPOCHSECONDS", "PIPESTATUS", "DIRSTACK", "COMP_*", "_", "__danaco*", "PWD", "SHLVL", "OPTIND", "OPTERR", "HOSTNAME",
  "HOSTTYPE", "MACHTYPE", "OSTYPE", "IFS", "PS1", "PS2", "PS4", "MAILCHECK", "HISTFILE", "HISTFILESIZE", "HISTSIZE", "COLUMNS", "LINES",
];
/**
 * Mikrosekundy od epoki; separator dziesiętny zależy od ustawień regionalnych, więc usuwane są oba.
 */
const EPOCH_MICROSECONDS = "${EPOCHREALTIME/[.,]/}";

/**
 * Definicje pomocnicze sesji; `__danaco_done` zapisuje migawkę i wynik, potem sygnał końca na fd 3.
 */
const BOOTSTRAP = String.raw`
builtin unset __DANACO_SIGNAL_FD
builtin set +o history 2>/dev/null; builtin unset PROMPT_COMMAND
__danaco_state() {
  local IFS=$' \t\n' __danaco_f="$1" __danaco_v __danaco_e="" __danaco_m
  builtin set +f
  [ ! -f "$__DANACO_STATE_DIR/shell.pid" ] || [ "$(<"$__DANACO_STATE_DIR/shell.pid")" = "$$" ] || return 0
  __danaco_m=$(builtin umask); builtin umask 077
  {
    builtin alias -p
    while IFS= read -r __danaco_v; do
      case "$__danaco_v" in __danaco*) continue ;; esac
      builtin declare -f -- "$__danaco_v" 2>/dev/null
    done < <(builtin compgen -A function)
    while IFS= read -r __danaco_v; do
      case "$__danaco_v" in %SKIP%) continue ;; esac
      builtin declare -p -- "$__danaco_v" 2>/dev/null
    done < <(builtin compgen -v)
    while IFS= read -r __danaco_v; do __danaco_e+=" $__danaco_v"; done < <(builtin compgen -e)
    builtin printf '__danaco_exported=%q\n' "$__danaco_e "
    builtin shopt -p
    while IFS= read -r __danaco_v; do
      case "$__danaco_v" in *' history'|*' errexit') continue ;; esac
      builtin printf '%s\n' "$__danaco_v"
    done < <(builtin set +o)
  } >| "$__danaco_f.tmp" 2>/dev/null && command mv -f -- "$__danaco_f.tmp" "$__danaco_f"
  builtin printf '%s' "$PWD" >| "$__DANACO_STATE_DIR/cwd.tmp" && command mv -f -- "$__DANACO_STATE_DIR/cwd.tmp" "$__DANACO_STATE_DIR/cwd"
  builtin umask "$__danaco_m"
}
__danaco_restore() {
  local IFS=$' \t\n' __danaco_v
  builtin set +f
  if [ -n "${"$"}{__danaco_exported:-}" ]; then
    for __danaco_v in $(builtin compgen -e); do
      case "$__danaco_exported" in *" $__danaco_v "*) ;; *) case "$__danaco_v" in DANACO_*|TMPDIR|PATH|HOME) ;; *) builtin unset -- "$__danaco_v" ;; esac ;; esac
    done
  fi
  [ -f "$__DANACO_STATE_DIR/cwd" ] && builtin cd -- "$(<"$__DANACO_STATE_DIR/cwd")" 2>/dev/null
  return 0
}
__danaco_done() {
  local __danaco_d="$1" __danaco_rc="$2" __danaco_t1=%EPOCH%
  __danaco_state "$__DANACO_STATE_DIR/state.sh"
  builtin printf '%s' "$PWD" >| "$__danaco_d/cwd"
  builtin printf '{"exitCode": %d, "signal": "", "timedOut": false, "stopped": false, "usage": {}, "ended": %d, "durationMs": %d}\n' \
    "$__danaco_rc" "$((__danaco_t1 / 1000))" "$(((__danaco_t1 - __danaco_t0) / 1000))" \
    >| "$__danaco_d/result.json.tmp" && command mv -f -- "$__danaco_d/result.json.tmp" "$__danaco_d/result.json"
  builtin printf 'done %s %s\n' "$__danaco_rc" "$__danaco_d" >&3
}
`
  .replace("%SKIP%", SKIPPED_VARIABLES.join("|"))
  .replace("%EPOCH%", EPOCH_MICROSECONDS);

/** Cytowanie argumentu dla bash (odpowiednik `shlex.quote`). */
function shellQuote(value: string): string {
  if (value !== "" && /^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return "'" + value.replace(/'/g, "'\"'\"'") + "'";
}

// --- Błąd zajętej powłoki ---
/** Powłoka wykonuje inne polecenie; komunikat niesie identyfikator zadania. */
class SessionBusy extends Error {
  constructor(jobId: string) {
    super(jobId);
    this.name = "SessionBusy";
  }
}

/** Parametry wykonania polecenia w sesji. */
interface RunOptions {
  oneOffCwd?: string;
  oneOffEnv?: Record<string, string>;
  mergeStderr?: boolean;
  startCwd?: string;
  limits?: JobLimits;
  onDone: (code: number) => void;
}

// --- Proces bash sesji ---
/**
 * Proces `bash` sesji z kanałem sygnałów końca (fd 3); jedno polecenie naraz. Kod ≥ 1000 albo
 * < 0 w `onDone` oznacza koniec procesu powłoki (exit, `set -e`, sygnał).
 */
class ShellSession {
  readonly name: string;
  readonly stateDir: string;
  readonly clock: Clock;
  restored = false;
  current: Job | null = null;
  detached = false;
  #process!: ChildProcess;
  #exited: number | null = null;
  #locked = false;
  #waiters: Array<() => void> = [];
  readonly #callbacks = new Map<string, (code: number) => void>();
  #ready: ((value: boolean) => void) | null = null;

  private constructor(name: string, stateDir: string, clock: Clock) {
    this.name = name;
    this.stateDir = stateDir;
    this.clock = clock;
  }

  /** Uruchamia powłokę, odtwarza migawkę i czeka na gotowość najwyżej `readyTimeoutMs`. */
  static async create(name: string, stateDir: string, env: Record<string, string>, cwd: string, clock: Clock, readyTimeoutMs: number): Promise<ShellSession> {
    const session = new ShellSession(name, stateDir, clock);
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const logFd = fs.openSync(path.join(stateDir, "shell.log"), "a", 0o600);
    const child = spawn("bash", ["--noprofile", "--norc"], {
      cwd, env: { ...env, __DANACO_STATE_DIR: stateDir, __DANACO_SIGNAL_FD: "3" }, detached: true, stdio: ["pipe", logFd, logFd, "pipe"],
    });
    fs.closeSync(logFd);
    session.#process = child;
    const ready = new Promise<boolean>((resolve) => {
      session.#ready = resolve;
    });
    if (child.pid === undefined) throw await new Promise<Error>((resolve) => child.once("error", resolve));
    atomicWrite(path.join(stateDir, "shell.pid"), String(child.pid ?? 0));
    session.#listen(child.stdio[3] as Readable);
    child.on("exit", (code, signal) => session.#exit(code, signal));
    session.restored = fs.existsSync(path.join(stateDir, "state.sh"));
    session.#send(BOOTSTRAP);
    session.#send('[ -f "$__DANACO_STATE_DIR/state.sh" ] && builtin source -- "$__DANACO_STATE_DIR/state.sh" 2>/dev/null; __danaco_restore; builtin printf \'ready\\n\' >&3');
    const cancel = clock.setTimeout(() => session.#ready?.(false), readyTimeoutMs);
    const ok = await ready;
    cancel();
    if (!ok) {
      await session.close();
      throw new Error("The session shell did not report readiness.");
    }
    return session;
  }

  /** PID procesu bash sesji. */
  get pid(): number {
    return this.#process.pid ?? 0;
  }

  /** Czy proces powłoki jeszcze działa. */
  alive(): boolean {
    return this.#exited === null;
  }

  /** Czy powłoka wykonuje polecenie. */
  busy(): boolean {
    return this.#locked;
  }

  /** Wysyła wiersze do stdin powłoki; zamknięte stdin daje błąd. */
  #send(text: string): void {
    const stdin = this.#process.stdin;
    if (stdin === null || stdin.destroyed) throw new Error("the shell stdin is closed");
    stdin.write(text.replace(/\n+$/, "") + "\n");
  }

  /** Czyta kanał sygnałów (fd 3) wiersz po wierszu. */
  #listen(stream: Readable): void {
    let buffer = "";
    stream.setEncoding("utf-8");
    stream.on("data", (chunk: string) => {
      buffer += chunk;
      let cut = buffer.indexOf("\n");
      while (cut >= 0) {
        this.#line(buffer.slice(0, cut));
        buffer = buffer.slice(cut + 1);
        cut = buffer.indexOf("\n");
      }
    });
  }

  /** Obsługuje wiersz kanału: `ready` albo `done <kod> <katalog>`. */
  #line(line: string): void {
    const parts = line.split(" ", 3);
    if (parts[0] === "ready") this.#ready?.(true);
    else if (parts[0] === "done" && parts.length === 3 && parts[2] !== undefined) {
      const callback = this.#callbacks.get(parts[2]);
      this.#callbacks.delete(parts[2]);
      const code = /^-?\d+$/.test(parts[1] ?? "") ? Number(parts[1]) : 1;
      callback?.(code);
    }
  }

  /** Koniec procesu powłoki: oczekujące polecenia dostają kod ≥ 1000 albo ujemny numer sygnału. */
  #exit(code: number | null, signal: NodeJS.Signals | null): void {
    const number = signal === null ? 0 : ((os.constants.signals as Record<string, number>)[signal] ?? 0);
    this.#exited = signal !== null ? -number : (code ?? 0);
    this.#ready?.(false);
    const pending = [...this.#callbacks.entries()];
    this.#callbacks.clear();
    for (const [, callback] of pending) callback(this.#exited < 0 ? this.#exited : this.#exited + 1000);
  }

  /** Zajmuje powłokę na jedno polecenie; po `timeoutMs` bez zwolnienia rzuca `SessionBusy`. */
  async acquire(timeoutMs: number): Promise<void> {
    if (!this.#locked) {
      this.#locked = true;
      return;
    }
    const granted = await new Promise<boolean>((resolve) => {
      const wake = (): void => {
        cancel();
        resolve(true);
      };
      const cancel = this.clock.setTimeout(() => {
        this.#waiters = this.#waiters.filter((item) => item !== wake);
        resolve(false);
      }, Math.max(0, timeoutMs));
      this.#waiters.push(wake);
    });
    if (!granted) throw new SessionBusy(this.current?.jobId ?? "");
  }

  /** Zwalnia powłokę: następny czekający dostaje ją od razu, inaczej powłoka jest wolna. */
  release(): void {
    const next = this.#waiters.shift();
    if (next !== undefined) next();
    else this.#locked = false;
  }

  /**
   * Wysyła polecenie zadania do powłoki; `onDone(kod)` woła czytelnik sygnałów. `startCwd`
   * przenosi powłokę do katalogu przed poleceniem (np. po wyjściu z katalogu chronionego).
   */
  run(job: Job, options: RunOptions): void {
    const directory = job.directory;
    const user = path.join(directory, "user.sh");
    atomicWrite(user, job.meta.command + "\n");
    const stdin = job.meta.stdin_path !== "" ? shellQuote(job.meta.stdin_path) : "/dev/null";
    let body = "builtin source -- " + shellQuote(user);
    const restrictions = limitPrefix(options.limits ?? {});
    const oneOffEnv = options.oneOffEnv ?? {};
    if ((options.oneOffCwd ?? "") !== "" || Object.keys(oneOffEnv).length > 0 || restrictions !== "") {
      const exports = Object.entries(oneOffEnv).map(([name, value]) => "builtin export " + name + "=" + shellQuote(value) + "; ").join("");
      const cd = (options.oneOffCwd ?? "") !== "" ? "builtin cd -- " + shellQuote(options.oneOffCwd ?? "") + " || builtin exit 1; " : "";
      body = "( " + restrictions + cd + exports + body + " )";
    }
    if ((options.startCwd ?? "") !== "") body = "builtin cd -- " + shellQuote(options.startCwd ?? "") + " 2>/dev/null; " + body;
    const errors = options.mergeStderr === true ? "2>&1" : "2>|" + shellQuote(job.stderrPath);
    this.current = job;
    this.#callbacks.set(directory, options.onDone);
    this.#send("__danaco_t0=" + EPOCH_MICROSECONDS + "; { " + body + "; } <" + stdin + " >|" + shellQuote(job.stdoutPath) + " " + errors + " 3>&-; __danaco_done " + shellQuote(directory) + ' "$?"');
  }

  /** Polecenie zostaje w tle: powłoka nie przyjmuje kolejnych poleceń i kończy się po bieżącym. */
  detach(): void {
    this.detached = true;
    try {
      this.#process.stdin?.end();
    } catch {
      return;
    }
  }

  /** Odłącza i kończy proces powłoki: TERM dla grupy, po 3 s KILL. */
  async close(kill = true): Promise<void> {
    this.detach();
    if (!kill || !this.alive()) return;
    try {
      process.kill(-this.pid, "SIGTERM");
    } catch {
      return;
    }
    const end = this.clock.monotonicNow() + 3000;
    while (this.alive() && this.clock.monotonicNow() < end) await sleep(50, this.clock);
    if (this.alive()) {
      try {
        process.kill(-this.pid, "SIGKILL");
      } catch {
        return;
      }
    }
  }

  /** Katalog z migawki (`cwd`) albo pusty napis. */
  cwd(): string {
    try {
      return fs.readFileSync(path.join(this.stateDir, "cwd"), "utf-8");
    } catch {
      return "";
    }
  }
}

// --- Pula powłok jednej sesji ---
/** Powód utworzenia powłoki: istniejąca, nowa albo odtworzona z migawki. */
type SessionReason = "" | "new" | "restored";

/** Opis powłoki dla `Jobs action=shells`. */
interface ShellInfo {
  shell: string;
  pid: number;
  alive: boolean;
  busy: boolean;
  cwd: string;
  job: string;
}

/**
 * Powłoki jednej sesji: nazwa → `ShellSession`; odłączona albo martwa jest zastępowana nową z
 * migawki.
 */
class SessionPool {
  readonly root: string;
  readonly clock: Clock;
  readonly #sessions = new Map<string, ShellSession>();

  constructor(root: string, clock: Clock) {
    this.root = root;
    this.clock = clock;
  }

  /** Katalog migawki stanu powłoki `name`. */
  stateDir(name: string): string {
    return path.join(this.root, "shells", name);
  }

  /** Powłoka `name` i powód jej utworzenia. */
  async get(name: string, envFn: () => Record<string, string>, cwd: string, readyTimeoutMs: number): Promise<[ShellSession, SessionReason]> {
    const existing = this.#sessions.get(name);
    if (existing !== undefined && existing.alive() && !existing.detached) return [existing, ""];
    const session = await ShellSession.create(name, this.stateDir(name), envFn(), cwd, this.clock, readyTimeoutMs);
    this.#sessions.set(name, session);
    return [session, session.restored ? "restored" : "new"];
  }

  /** Zamyka powłokę i kasuje jej migawkę (`state.sh`, `cwd`). */
  async reset(name: string): Promise<void> {
    const session = this.#sessions.get(name);
    this.#sessions.delete(name);
    if (session !== undefined) await session.close();
    for (const file of ["state.sh", "cwd"]) fs.rmSync(path.join(this.stateDir(name), file), { force: true });
  }

  /** Usuwa z puli dokładnie tę powłokę i kończy jej proces; pliki migawki zostają. */
  async discard(name: string, session: ShellSession): Promise<void> {
    if (this.#sessions.get(name) === session) this.#sessions.delete(name);
    await session.close();
  }

  /** Nazwy żywych, nieodłączonych powłok. */
  names(): string[] {
    return [...this.#sessions.entries()].filter(([, item]) => item.alive() && !item.detached).map(([name]) => name).sort();
  }

  /** Opis wszystkich powłok puli posortowany po nazwie. */
  describe(): ShellInfo[] {
    return [...this.#sessions.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, item]) => ({
        shell: name, pid: item.pid, alive: item.alive(), busy: item.busy(), cwd: item.cwd(),
        job: item.current !== null && item.busy() ? item.current.jobId : "",
      }));
  }

  /**
   * Skrypt odtwarzający stan powłoki `name` w osobnym procesie (zadanie w tle): migawka bez cwd.
   */
  prelude(name: string): string {
    const state = path.join(this.stateDir(name), "state.sh");
    return fs.existsSync(state) ? "[ -f " + shellQuote(state) + " ] && source -- " + shellQuote(state) + " 2>/dev/null; true" : "";
  }

  /** Zamyka wszystkie powłoki puli. */
  async closeAll(): Promise<void> {
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    for (const session of sessions) await session.close();
  }
}

export { NAME_RE, DEFAULT_NAME, BOOTSTRAP, ShellSession, SessionPool, SessionBusy, shellQuote };
export type { RunOptions, SessionReason, ShellInfo };
