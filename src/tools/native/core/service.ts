// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi długotrwałe procesy usługowe sesji. Uruchamia je z przechwyceniem
//   strumieni wyjścia do plików sesji, nadzoruje bezczynność, udostępnia zapis na wejście procesu i
//   subskrypcję jego wyjścia, zatrzymuje procesy własne oraz procesy innych gospodarzy tej samej
//   sesji, przejmuje i kończy procesy gospodarza, który już nie istnieje, oraz utrwala ich stan.
// Zależności: moduły środowiska uruchomieniowego `node:child_process`, `node:fs` i `node:string_decoder`,
//   kontrakt zegara, klasa błędu i typy procesów usługowych z modułu kontraktu, znakowanie i kończenie
//   procesów z modułu procesów, magazyn plików sesji oraz źródło zmiennych środowiskowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { closeSync, openSync, readFileSync, readdirSync, writeSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import type { Clock } from "./clock.ts";
import { ToolError } from "./contract.ts";
import type { ServiceListener, ServiceProcess, ServiceProcessRecord, ServiceProcessRequest, ServiceProcesses } from "./contract.ts";
import { CALL_TOKEN, callToken, childEnvironment, killTree } from "./process.ts";
import type { StrayProcess } from "./process.ts";
import type { SessionStore } from "./session.ts";
import type { EnvSource } from "./settings.ts";

/** Nazwa podkatalogu sesji przechowującego rekordy stanu procesów usługowych. */
const SERVICE_DIRECTORY = "services";
const SERVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RECORD_FILE = /^(.+)\.json$/;
const NO_TIMER = (): void => undefined;

type Stream = "stdout" | "stderr";

/** Zależności zarządcy procesów usługowych: magazyn sesji, zegar, środowisko, katalog bieżący, karencja, limit, audyt oraz izolacja. */
interface ServiceHost {
  store: SessionStore;
  clock: Clock;
  env: EnvSource;
  cwd: string;
  graceMs: number;
  /** Najwyższa liczba działających procesów usługowych tego gospodarza. */
  max(): number;
  audit(event: Record<string, unknown>): void;
  /** Polecenie w izolacji od katalogów stanu Operatora; bez działającej izolacji bez zmian. */
  wrap?(argv: readonly string[]): string[];
}

/** Inicjator uruchomienia: narzędzie zlecające oraz zadanie, w którego ramach powstał proces usługowy. */
interface Initiator {
  tool: string;
  work: string;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Znacznik startu procesu z `/proc`; pusty, gdy system go nie udostępnia albo proces nie istnieje. */
function processStamp(pid: number): string {
  try {
    const stat = readFileSync("/proc/" + pid + "/stat", "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? "";
  } catch {
    return "";
  }
}

function recordFile(name: string): string {
  return SERVICE_DIRECTORY + "/" + name + ".json";
}

function quietly(action: () => void): void {
  try {
    action();
  } catch {
    return;
  }
}

class LineSplitter {
  readonly #decoder = new StringDecoder("utf8");
  #pending = "";

  push(chunk: Buffer): string[] {
    const lines = (this.#pending + this.#decoder.write(chunk)).split("\n");
    this.#pending = lines.pop() ?? "";
    return lines;
  }

  flush(): string[] {
    const rest = this.#pending + this.#decoder.end();
    this.#pending = "";
    return rest === "" ? [] : [rest];
  }
}

interface RunningHooks {
  save(record: ServiceProcessRecord): void;
  closed(service: RunningService): void;
}

/** Działający proces usługowy tego gospodarza. */
class RunningService implements ServiceProcess {
  readonly name: string;
  readonly pid: number;
  readonly record: ServiceProcessRecord;
  readonly closed: Promise<void>;
  readonly #child: ChildProcess;
  readonly #host: ServiceHost;
  readonly #hooks: RunningHooks;
  readonly #listeners = new Set<ServiceListener>();
  readonly #files: Record<Stream, number | null>;
  readonly #splitters: Record<Stream, LineSplitter> = { stdout: new LineSplitter(), stderr: new LineSplitter() };
  readonly #idleMs: number;
  #activity: number;
  #stopping = false;
  #cancelIdle = NO_TIMER;
  #cancelKill = NO_TIMER;

  constructor(child: ChildProcess, record: ServiceProcessRecord, idleMs: number, host: ServiceHost, hooks: RunningHooks) {
    this.name = record.name;
    this.pid = record.pid;
    this.record = record;
    this.#child = child;
    this.#host = host;
    this.#hooks = hooks;
    this.#idleMs = idleMs;
    this.#activity = host.clock.monotonicNow();
    this.#files = { stdout: record.stdoutPath === "" ? null : openSync(record.stdoutPath, "w", 0o600), stderr: record.stderrPath === "" ? null : openSync(record.stderrPath, "w", 0o600) };
    child.stdin?.on("error", () => undefined);
    child.stdout?.on("data", (chunk: Buffer) => this.#onData("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => this.#onData("stderr", chunk));
    this.closed = new Promise((resolve) => child.on("close", (exitCode, signal) => resolve(this.#onClose(exitCode, signal))));
    if (idleMs > 0) this.#cancelIdle = host.clock.setTimeout(() => this.#onIdle(), idleMs, { unref: true });
  }

  /** Zwraca kopię rekordu stanu procesu usługowego. */
  info(): ServiceProcessRecord {
    return { ...this.record };
  }

  /** Zapisuje dane na wejście procesu; zwraca `false`, gdy proces nie działa albo wejście jest zamknięte. */
  write(data: string | Uint8Array): boolean {
    const input = this.#child.stdin;
    if (this.record.state !== "running" || input === null || !input.writable) return false;
    this.#activity = this.#host.clock.monotonicNow();
    input.write(data);
    return true;
  }

  /** Zamyka strumień wejścia procesu, sygnalizując koniec przekazywanych danych. */
  closeInput(): void {
    const input = this.#child.stdin;
    if (input !== null && input.writable) input.end();
  }

  /**
   * Rejestruje odbiorcę zdarzeń wyjścia i zakończenia procesu.
   *
   * @param listener Odbiorca zdarzeń procesu usługowego.
   * @returns Funkcja usuwająca subskrypcję.
   */
  subscribe(listener: ServiceListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Rozpoczyna zatrzymanie procesu sygnałem przerwania, a po karencji wymusza jego zakończenie.
   *
   * @param reason Powód zatrzymania zapisywany w rekordzie i dzienniku audytu.
   */
  stop(reason = "zatrzymane na żądanie"): void {
    if (this.record.state !== "running" || this.#stopping) return;
    this.#stopping = true;
    this.record.reason = reason;
    this.#host.audit({ event: "service_stop", service: this.name, reason });
    const strays = this.#signal("SIGTERM");
    this.#cancelKill = this.#host.clock.setTimeout(() => this.#signal("SIGKILL", strays), this.#host.graceMs, { unref: true });
  }

  /** Natychmiastowe zakończenie grupy przy zamykaniu procesu gospodarza. */
  kill(): void {
    this.#signal("SIGKILL");
  }

  /** Sygnał do grupy procesu usługowego i do procesów, które ją opuściły. */
  #signal(signal: NodeJS.Signals, known: readonly StrayProcess[] = []): StrayProcess[] {
    return killTree(this.pid, signal, callToken(this.#host.store.id, "service", this.name), known);
  }

  #onData(stream: Stream, chunk: Buffer): void {
    this.#activity = this.#host.clock.monotonicNow();
    const file = this.#files[stream];
    if (file !== null) writeSync(file, chunk);
    const lines = this.#splitters[stream].push(chunk);
    for (const listener of this.#listeners) {
      quietly(() => listener.data?.(stream, chunk));
      for (const line of lines) quietly(() => listener.line?.(stream, line));
    }
  }

  #onIdle(): void {
    if (this.record.state !== "running") return;
    const quiet = this.#host.clock.monotonicNow() - this.#activity;
    if (quiet >= this.#idleMs) {
      this.stop("bezczynność " + this.#idleMs + " ms");
      return;
    }
    this.#cancelIdle = this.#host.clock.setTimeout(() => this.#onIdle(), this.#idleMs - quiet, { unref: true });
  }

  #onClose(exitCode: number | null, signal: string | null): void {
    this.#cancelIdle();
    for (const stream of ["stdout", "stderr"] as const) {
      const lines = this.#splitters[stream].flush();
      for (const listener of this.#listeners) for (const line of lines) quietly(() => listener.line?.(stream, line));
      const file = this.#files[stream];
      if (file !== null) closeSync(file);
    }
    Object.assign(this.record, { state: this.#stopping ? "stopped" : "exited", endedAt: this.#host.clock.now(), exitCode, signal });
    this.#hooks.save(this.record);
    this.#host.audit({ event: "service_exit", service: this.name, state: this.record.state, code: exitCode, signal });
    this.#hooks.closed(this);
    const final = this.info();
    for (const listener of this.#listeners) quietly(() => listener.exit?.(final));
    this.#listeners.clear();
  }
}

/** Rejestr procesów usługowych sesji ze stanem w `$DANACO_SESSION/native/services`. */
class ServiceManager {
  readonly #host: ServiceHost;
  readonly #running = new Map<string, RunningService>();
  readonly #onExit = (): void => {
    for (const service of this.#running.values()) service.kill();
  };

  constructor(host: ServiceHost) {
    this.#host = host;
    host.store.area(SERVICE_DIRECTORY);
  }

  /**
   * Uruchamia nowy proces usługowy zgodnie z żądaniem, przechwytując jego wyjście i utrwalając rekord stanu.
   *
   * @param request Opis procesu usługowego: nazwa, wiersz polecenia, przechwytywanie, izolacja i limit bezczynności.
   * @param by Inicjator uruchomienia wskazujący narzędzie i zadanie zlecające.
   * @returns Uchwyt działającego procesu usługowego.
   * @throws ToolError przy niepoprawnym żądaniu, zajętej nazwie, przekroczeniu limitu albo niepowodzeniu uruchomienia.
   */
  start(request: ServiceProcessRequest, by: Initiator): ServiceProcess {
    const program = this.#validated(request);
    const capture = request.capture ?? "stderr";
    const base = SERVICE_DIRECTORY + "/" + request.name;
    const stdoutPath = capture === "all" ? this.#host.store.target(base + ".stdout") : "";
    const stderrPath = capture === "none" ? "" : this.#host.store.target(base + ".stderr");
    const argv = request.isolate === true && this.#host.wrap !== undefined ? this.#host.wrap(request.argv) : request.argv;
    const child = spawn(argv[0] ?? program, argv.slice(1), {
      cwd: request.cwd ?? this.#host.cwd,
      env: childEnvironment(this.#host.env, { ...request.env, [CALL_TOKEN]: callToken(this.#host.store.id, "service", request.name) }),
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.on("error", () => undefined);
    if (child.pid === undefined) throw new ToolError("spawn_failed", "Nie udało się uruchomić procesu usługowego " + request.name + " (" + program + ").");
    const record: ServiceProcessRecord = {
      name: request.name,
      program,
      pid: child.pid,
      host: process.pid,
      state: "running",
      startedAt: this.#host.clock.now(),
      endedAt: null,
      exitCode: null,
      signal: null,
      tool: by.tool,
      work: by.work,
      stdoutPath,
      stderrPath,
      reason: "",
      stamp: processStamp(child.pid),
    };
    const service = new RunningService(child, record, request.idleMs ?? 0, this.#host, { save: (item) => this.#save(item), closed: (item) => this.#release(item) });
    if (this.#running.size === 0) process.on("exit", this.#onExit);
    this.#running.set(record.name, service);
    this.#save(record);
    this.#host.audit({ event: "service_start", service: record.name, pid: record.pid, tool: by.tool, work: by.work });
    return service;
  }

  /** Zwraca uchwyt działającego procesu usługowego o podanej nazwie albo `undefined`, gdy proces nie działa w tym gospodarzu. */
  get(name: string): ServiceProcess | undefined {
    return this.#running.get(name);
  }

  /** Zwraca rekordy wszystkich procesów usługowych sesji, łącząc procesy własne i stan z dysku, uporządkowane według nazwy. */
  list(): ServiceProcessRecord[] {
    const names = readdirSync(this.#host.store.path(SERVICE_DIRECTORY)).flatMap((file) => RECORD_FILE.exec(file)?.[1] ?? []);
    return names.sort().flatMap((name) => this.#running.get(name)?.info() ?? this.#load(name) ?? []);
  }

  /** Zatrzymuje proces własny albo proces innego gospodarza tej sesji; `false`, gdy nie działa. */
  stop(name: string, reason?: string): boolean {
    const own = this.#running.get(name);
    if (own !== undefined) {
      own.stop(reason);
      return true;
    }
    const record = this.#load(name);
    if (record === undefined || record.state !== "running" || !this.#sameProcess(record)) return false;
    killTree(record.pid, "SIGTERM", callToken(this.#host.store.id, "service", record.name));
    this.#host.audit({ event: "service_stop", service: name, foreign: true });
    return true;
  }

  /** Oznacza jako utracone procesy gospodarza, który już nie istnieje, i kończy ich pozostałe grupy. */
  recover(): ServiceProcessRecord[] {
    const lost: ServiceProcessRecord[] = [];
    for (const record of this.list()) {
      if (record.state !== "running" || record.host === process.pid || alive(record.host)) continue;
      if (this.#sameProcess(record)) killTree(record.pid, "SIGTERM", callToken(this.#host.store.id, "service", record.name));
      const updated: ServiceProcessRecord = { ...record, state: "lost", endedAt: this.#host.clock.now(), reason: "proces gospodarza zakończony" };
      this.#save(updated);
      this.#host.audit({ event: "service_lost", service: record.name });
      lost.push(updated);
    }
    return lost;
  }

  /** Zatrzymuje wszystkie procesy własne; obietnica spełnia się po ich zakończeniu. */
  shutdown(reason: string): Promise<void> {
    const services = [...this.#running.values()];
    for (const service of services) service.stop(reason);
    return Promise.all(services.map((service) => service.closed)).then(() => undefined);
  }

  /**
   * Buduje widok procesów usługowych dla inicjatora, w którym uruchomienia są wiązane z jego narzędziem i zadaniem.
   *
   * @param by Inicjator, dla którego budowany jest widok.
   * @returns Widok operacji na procesach usługowych.
   */
  view(by: Initiator): ServiceProcesses {
    return { start: (request) => this.start(request, by), get: (name) => this.get(name), list: () => this.list(), stop: (name, reason) => this.stop(name, reason) };
  }

  #validated(request: ServiceProcessRequest): string {
    const program = request.argv[0];
    if (!SERVICE_NAME.test(request.name)) throw new ToolError("invalid_argument", "name: niepoprawna nazwa procesu usługowego");
    if (program === undefined || program === "") throw new ToolError("invalid_argument", "argv: wymagany program");
    if (request.idleMs !== undefined && !(request.idleMs > 0)) throw new ToolError("invalid_argument", "idleMs: wymagana liczba dodatnia");
    const known = this.#running.get(request.name)?.info() ?? this.#load(request.name);
    if (known !== undefined && known.state === "running" && (known.host === process.pid || alive(known.host)))
      throw new ToolError("service_exists", "Proces usługowy " + request.name + " już działa (PID " + known.pid + ").", "Użyj uchwytu z processes.get albo zatrzymaj proces.");
    if (this.#running.size >= this.#host.max()) throw new ToolError("service_limit", "Osiągnięto limit procesów usługowych (" + this.#host.max() + ").");
    return program;
  }

  #sameProcess(record: ServiceProcessRecord): boolean {
    return record.stamp !== "" && processStamp(record.pid) === record.stamp;
  }

  #release(service: RunningService): void {
    if (this.#running.get(service.name) === service) this.#running.delete(service.name);
    if (this.#running.size === 0) process.off("exit", this.#onExit);
  }

  #save(record: ServiceProcessRecord): void {
    quietly(() => this.#host.store.write(recordFile(record.name), JSON.stringify(record)));
  }

  #load(name: string): ServiceProcessRecord | undefined {
    try {
      const text = this.#host.store.read(recordFile(name));
      return text === null ? undefined : (JSON.parse(text) as ServiceProcessRecord);
    } catch {
      return undefined;
    }
  }
}

export { SERVICE_DIRECTORY, ServiceManager, processStamp };
export type { ServiceHost, Initiator };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
