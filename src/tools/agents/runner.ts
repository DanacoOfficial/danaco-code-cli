// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: proces agenta w tle.
// Odpowiedzialność: moduł uruchamia i prowadzi proces agenta w tle: startuje go w nowej grupie
// procesu ze środowiskiem z kontekstu narzędzia, prowadzi pętlę pracy z Code CLI w trybie strumienia
// zdarzeń z przekazywaniem wiadomości skrzynki na wejście i zapisem zdarzeń do stanu, a także
// obsługuje znacznik zatrzymania, czas pracy i zamknięcie po bezczynności.
// Zależności: moduł korzysta z uruchamiania procesu potomnego, z funkcji systemu plików i ścieżek, z
// konwersji adresu pliku, z uśpienia i zegara systemowego, z typu zegara i źródła środowiska, z
// kluczy pamięci podręcznej, z obsługi błędów protokołu i blokady sesji oraz z konfiguracji i
// magazynu stanu agentów.

import { spawn } from "node:child_process";
import { appendFileSync, closeSync, openSync, readFileSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sleep, systemClock } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { inheritedCacheVariables } from "../../cache/keys.ts";
import { RESUME_SESSION_LIVE_ELSEWHERE, SESSION_LIVE_ELSEWHERE_DETAIL, formatDaemonError } from "../../agents/daemon-protocol.ts";
import { lockRefusal } from "../../session/lock.ts";
import { agentsVariableNames, readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import { AgentStore, FILES, isoNow, processAlive, readJson, systemAccount, truncate, writeJson } from "./store.ts";
import type { AgentRecord } from "./store.ts";

/** Zmienne hosta przekazywane procesowi w tle (lista dozwolona). */
const INHERITED_ENV = ["PATH", "HOME", "USER", "LANG", "LC_ALL", "TMPDIR"];

/** Ścieżka modułu startowego procesu w tle (ten moduł uruchomiony jako program). */
const RUNNER_MAIN = fileURLToPath(import.meta.url);

/** Rodzaj sesji Code CLI agenta w zmiennej DANACO_SESSION_KIND: sesja w tle. */
const AGENT_SESSION_KIND = "bg";

/** Nazwa pliku ze strumieniem błędów procesu Code CLI. */
const CLI_STDERR = "stderr.log";

/**
 * Buduje środowisko procesu agenta w tle: ogranicza zmienne do listy dozwolonej uzupełnionej o
 * zmienne grup agentów i pamięci podręcznej, ustawia konto systemowe oraz znacznik procesu
 * podagenta.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Mapa zmiennych środowiskowych procesu agenta w tle.
 */
function runnerEnvironment(env: EnvSource): Record<string, string> {
  const allowed = new Set([...INHERITED_ENV, ...agentsVariableNames(), ...inheritedCacheVariables()]);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined && allowed.has(key)) out[key] = value;
  out["USER"] = systemAccount(env);
  out["DANACO_SUBAGENT"] = "1";
  return out;
}

/**
 * Odczytuje środowisko procesu w tle zapisane w katalogu agenta; brak albo niepoprawny plik daje
 * wartość pustą.
 *
 * @param directory Katalog agenta.
 * @returns Mapa zmiennych środowiskowych procesu w tle albo wartość pusta.
 */
function readRunnerEnvironment(directory: string): Record<string, string> | null {
  const raw = readJson(join(directory, FILES.environment));
  if (raw === null) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") out[key] = value;
  return out;
}

/**
 * Uruchamia proces agenta w tle dla katalogu agenta w nowej grupie procesu, z wejściem z urządzenia
 * pustego i wyjściami do pliku dziennika, zapisując wcześniej środowisko w katalogu agenta.
 *
 * @param directory Katalog agenta.
 * @param env Źródło zmiennych środowiskowych.
 * @returns Identyfikator uruchomionego procesu.
 * @throws Błąd, gdy uruchomienie procesu nie zwróci identyfikatora.
 */
function launchRunner(directory: string, env: EnvSource): number {
  const childEnv = runnerEnvironment(env);
  writeJson(join(directory, FILES.environment), childEnv);
  const log = openSync(join(directory, FILES.runnerLog), "a", 0o600);
  try {
    const child = spawn(process.execPath, [RUNNER_MAIN, directory], { detached: true, stdio: ["ignore", log, log], env: childEnv });
    child.unref();
    if (child.pid === undefined) throw new Error("spawn returned no pid");
    return child.pid;
  } finally {
    closeSync(log);
  }
}

/**
 * Wysyła sygnał zakończenia do grupy procesu agenta w tle, który nie zakończył się po znaczniku
 * zatrzymania w czasie łaski; martwy proces jest pomijany.
 *
 * @param pid Identyfikator procesu albo wartość pusta.
 * @returns Wartość pusta po próbie wysłania sygnału.
 */
function terminateRunner(pid: number | null): void {
  if (!processAlive(pid)) return;
  try {
    process.kill(-(pid as number), "SIGTERM");
  } catch {
    try {
      process.kill(pid as number, "SIGTERM");
    } catch {
      return;
    }
  }
}

/**
 * Zapisuje znacznik zatrzymania i oczekuje przez skonfigurowany czas na zakończenie procesu agenta;
 * gdy proces nadal żyje, sygnał zakończenia grupy procesu wysyłany jest po pozostałym czasie łaski
 * odliczanym w tle.
 *
 * @param store Magazyn stanu agentów sesji.
 * @param record Wpis agenta.
 * @param settings Ustawienia podsystemu agentów z czasami oczekiwania i łaski.
 * @param clock Zegar dostarczający czas bieżący i planowanie w tle.
 * @returns Wartość pusta po złożeniu żądania zatrzymania.
 */
async function stopAgent(store: AgentStore, record: AgentRecord, settings: AgentsSettings, clock: Clock): Promise<void> {
  store.writeMarker(record.number, FILES.stopMarker, isoNow(clock.now()));
  const deadline = clock.monotonicNow() + settings.STOP_WAIT_S * 1000;
  while (processAlive(record.runnerPid) && clock.monotonicNow() < deadline) await sleep(settings.STOP_POLL_MS, clock);
  if (processAlive(record.runnerPid))
    clock.setTimeout(() => terminateRunner(record.runnerPid), Math.max(settings.STOP_GRACE_S - settings.STOP_WAIT_S, 0) * 1000, { unref: true });
}

/**
 * Buduje jednowierszowy opis podglądu ze zdarzenia strumienia Code CLI: treść wypowiedzi, wywołania
 * narzędzi albo wynik tury; zdarzenia bez treści dają wartość pustą.
 *
 * @param event Zdarzenie strumienia w postaci obiektu.
 * @param limit Limit długości fragmentów treści.
 * @returns Jednowierszowy opis zdarzenia albo wartość pusta.
 */
function eventDescription(event: Record<string, unknown>, limit: number): string | null {
  const type = event["type"];
  const message = event["message"];
  const content = message !== null && typeof message === "object" ? (message as Record<string, unknown>)["content"] : undefined;
  if (type === "assistant" && Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content as Record<string, unknown>[]) {
      if (block["type"] === "text" && String(block["text"] ?? "").trim().length > 0) parts.push("writes: " + truncate(block["text"], limit));
      else if (block["type"] === "tool_use") {
        const input = (block["input"] ?? {}) as Record<string, unknown>;
        const main = input["command"] ?? input["file_path"] ?? input["pattern"] ?? input["path"] ?? JSON.stringify(input);
        parts.push("tool " + String(block["name"]) + ": " + truncate(main, limit));
      }
    }
    return parts.length > 0 ? parts.join("; ") : null;
  }
  if (type === "result") return "end of turn (" + String(event["subtype"]) + "): " + truncate(event["result"], limit);
  return null;
}

/**
 * Prowadzi jedno uruchomienie Code CLI z wiadomościami ze skrzynki: zapisuje stan po każdym
 * zdarzeniu, przekazuje nowe wiadomości na wejście oraz kończy pracę po znaczniku zatrzymania, po
 * upływie czasu pracy albo po bezczynności następującej po wyniku tury.
 */
/**
 * Pojedynczy przebieg procesu agenta w tle: wiąże magazyn stanu, wpis agenta, ustawienia, zegar i
 * środowisko, prowadzi obsługę zdarzeń strumienia Code CLI, przekazywanie wiadomości skrzynki oraz
 * zapis stanu po każdym zdarzeniu.
 */
class AgentRun {
  readonly #store: AgentStore;
  readonly #settings: AgentsSettings;
  readonly #clock: Clock;
  readonly #env: EnvSource;
  readonly #directory: string;
  record: AgentRecord;
  lastEventAt: number;
  hadResult = false;
  turnResult: Record<string, unknown> | null = null;
  stopped = false;
  events = 0;
  #baseCost: number;

  /** Wiąże przebieg z magazynem, wpisem, ustawieniami, zegarem i środowiskiem procesu. */
  constructor(store: AgentStore, record: AgentRecord, settings: AgentsSettings, clock: Clock, env: EnvSource) {
    this.#store = store;
    this.record = record;
    this.#settings = settings;
    this.#clock = clock;
    this.#env = env;
    this.#directory = store.agentDir(record.number);
    this.lastEventAt = clock.monotonicNow();
    this.#baseCost = record.totalCostUsd;
  }

  /** Nakłada zmiany na wpis i zapisuje go w magazynie. */
  save(changes: Partial<AgentRecord>): void {
    this.record = { ...this.record, ...changes };
    this.#store.save(this.record);
  }

  /** Obsługuje jedno zdarzenie strumienia wyjściowego Code CLI. */
  handleLine(line: string): void {
    appendFileSync(join(this.#directory, FILES.stream), line.endsWith("\n") ? line : line + "\n");
    this.lastEventAt = this.#clock.monotonicNow();
    this.events += 1;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = event["type"];
    if (type === "system" && event["subtype"] === "init") this.save({ cliSession: String(event["session_id"] ?? this.record.id), cliSessionCreated: true });
    else if (type === "assistant") {
      const description = eventDescription(event, 200);
      if (description !== null) this.save({ lastStep: truncate(description, this.#settings.STEP_LIMIT), state: "working" });
    } else if (type === "result") {
      this.turnResult = event;
      this.hadResult = true;
      const isError = event["is_error"] === true;
      const text = String(event["result"] ?? "");
      const cost = Number(event["total_cost_usd"] ?? 0);
      this.save({ result: text, turns: this.record.turns + 1, state: isError ? "error" : "ready", error: isError ? text : "", totalCostUsd: Math.round((this.#baseCost + (Number.isFinite(cost) ? cost : 0)) * 1e6) / 1e6 });
    }
  }

  /** Czy skrzynka ma nieodebrane wiadomości. */
  mailboxPending(): boolean {
    return this.#store.hasPendingMessage(this.record.number);
  }

  /** Przekazuje wiadomości ze skrzynki na wejście procesu; zwraca liczbę przekazanych. */
  feedMailbox(write: (text: string) => void): number {
    const mailbox = join(this.#directory, FILES.mailbox);
    let passed = 0;
    for (const name of readdirSync(mailbox).filter((entry) => entry.endsWith(".json")).sort()) {
      const path = join(mailbox, name);
      const data = readJson(path);
      if (data === null) continue;
      const text = String(data["tekst"] ?? "");
      write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }) + "\n");
      appendFileSync(join(this.#directory, FILES.stream), JSON.stringify({ type: "user", zrodlo: "skrzynka", message: { role: "user", content: [{ type: "text", text }] } }) + "\n");
      renameSync(path, path.slice(0, -".json".length) + ".odebrane");
      passed += 1;
      this.turnResult = null;
      this.lastEventAt = this.#clock.monotonicNow();
    }
    if (passed > 0) {
      this.#store.removeMarker(this.record.number, FILES.notifiedMarker);
      this.save({ state: "working", endedAt: null });
    }
    return passed;
  }

  /** Środowisko procesu Code CLI: rodzaj sesji i sesja nadrzędna trafiają do wpisu `session_start`. */
  cliEnvironment(): Record<string, string> {
    const parent = this.record.session.length > 0 ? { DANACO_PARENT_SESSION: this.record.session } : {};
    return { ...runnerEnvironment(this.#env), DANACO_AGENT_NUMBER: String(this.record.number), DANACO_SESSION_KIND: AGENT_SESSION_KIND, ...parent };
  }

  /** Opis wyjścia bez wyniku tury; odmowa wznowienia sesji otwartej w innym procesie ma własny kod. */
  exitFailure(code: number): string {
    let stderr = "";
    try {
      stderr = readFileSync(join(this.#directory, CLI_STDERR), "utf8");
    } catch {
      stderr = "";
    }
    const refusal = lockRefusal(stderr);
    if (refusal === undefined) return "Code CLI exited with code " + String(code) + " without a turn result";
    return formatDaemonError(RESUME_SESSION_LIVE_ELSEWHERE, undefined, SESSION_LIVE_ELSEWHERE_DETAIL + " (process " + String(refusal.pid) + ")");
  }

  /** Uruchamia Code CLI i pracuje do zamknięcia wejścia; zwraca kod wyjścia. */
  async runProcess(args: string[]): Promise<number> {
    const stderr = openSync(join(this.#directory, CLI_STDERR), "w", 0o600);
    const env = this.cliEnvironment();
    const cwd = this.record.workingDirectory.length > 0 ? { cwd: this.record.workingDirectory } : {};
    const child = Bun.spawn([this.#settings.CLI_COMMAND, ...args], { ...cwd, stdin: "pipe", stdout: "pipe", stderr, env });
    this.save({ processPid: child.pid });
    const reader = this.#consume(child.stdout);
    let stdinClosed = false;
    const deadline = this.#clock.monotonicNow() + this.#settings.WORK_TIME_S * 1000;
    const write = (text: string): void => {
      child.stdin.write(text);
      child.stdin.flush();
    };
    while (child.exitCode === null && !child.killed) {
      const stopRequested = this.#store.hasMarker(this.record.number, FILES.stopMarker);
      if (stopRequested || this.#clock.monotonicNow() > deadline) {
        this.stopped = stopRequested;
        child.kill("SIGTERM");
        break;
      }
      if (!stdinClosed) {
        try {
          this.feedMailbox(write);
        } catch {
          break;
        }
        const idle = this.#clock.monotonicNow() - this.lastEventAt > this.#settings.IDLE_CLOSE_S * 1000;
        if (this.hadResult && this.turnResult !== null && idle && !this.mailboxPending()) {
          stdinClosed = true;
          await child.stdin.end();
        }
      }
      await sleep(this.#settings.IDLE_POLL_MS, this.#clock);
    }
    const code = await child.exited;
    await reader;
    closeSync(stderr);
    return code;
  }

  async #consume(stream: ReadableStream<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk, { stream: true });
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.trim().length > 0) this.handleLine(line);
        index = buffer.indexOf("\n");
      }
    }
    if (buffer.trim().length > 0) this.handleLine(buffer);
  }
}

/**
 * Prowadzi główną pętlę procesu agenta w tle: dopóki skrzynka ma wiadomości, uruchamia Code CLI (za
 * pierwszym razem z identyfikatorem sesji, a następnie z wznowieniem sesji), a wyjątek sprowadza do
 * zapisu stanu błędu.
 *
 * @param directory Katalog agenta.
 * @param env Źródło zmiennych środowiskowych.
 * @param clock Zegar dostarczający czas bieżący; domyślnie zegar systemowy.
 * @returns Kod wyjścia procesu: zero po pomyślnym zakończeniu, wartość dodatnia przy błędzie albo braku danych wejściowych.
 */
async function runAgent(directory: string, env: EnvSource, clock: Clock = systemClock): Promise<number> {
  const settings = readAgentsSettings(env);
  const raw = readJson(join(directory, FILES.record));
  if (raw === null) return 2;
  const session = String(raw["sesja"] ?? "");
  const store = new AgentStore(settings, session, systemAccount(env));
  const initial = store.peek(Number(raw["nr"]));
  if (initial === null) return 2;
  const run = new AgentRun(store, { ...initial, runnerPid: process.pid }, settings, clock, env);
  run.save({ state: "starting", endedAt: null, error: "" });
  try {
    while (run.mailboxPending()) {
      if (run.record.maxTurns > 0 && run.record.turns >= run.record.maxTurns) {
        run.save({ state: "finished", endedAt: isoNow(clock.now()) });
        return 0;
      }
      const resume = run.record.cliSessionCreated && run.record.cliSession.length > 0;
      const args = [...settings.CLI_ARGS, ...(resume ? ["--resume", run.record.cliSession] : ["--session-id", run.record.id])];
      run.save({ modelAccount: "gateway", state: "working" });
      run.hadResult = false;
      run.turnResult = null;
      const code = await run.runProcess(args);
      if (run.stopped) {
        run.save({ state: "stopped", endedAt: isoNow(clock.now()) });
        return 0;
      }
      if (code !== 0 && !run.hadResult) throw new Error(run.exitFailure(code));
      if (!run.mailboxPending()) {
        run.save({ endedAt: isoNow(clock.now()) });
        await sleep(settings.MAILBOX_RECHECK_MS, clock);
      }
    }
    return 0;
  } catch (failure) {
    const message = failure instanceof Error ? failure.name + ": " + failure.message : String(failure);
    run.save({ state: "error", error: truncate(message, settings.ERROR_LIMIT), endedAt: isoNow(clock.now()) });
    return 1;
  }
}

/**
 * Uruchamia główną pętlę procesu agenta dla katalogu podanego w argumentach wiersza poleceń; brak
 * katalogu albo środowiska daje kod wyjścia dwa.
 *
 * @param argv Argumenty wiersza poleceń.
 * @returns Kod wyjścia procesu agenta.
 */
async function main(argv: string[]): Promise<number> {
  const directory = argv[2];
  if (directory === undefined || directory.length === 0) return 2;
  const env = readRunnerEnvironment(directory);
  if (env === null) return 2;
  return runAgent(directory, env);
}

if (import.meta.main) process.exitCode = await main(process.argv);

export { AgentRun, RUNNER_MAIN, eventDescription, launchRunner, main, readRunnerEnvironment, runAgent, runnerEnvironment, stopAgent, terminateRunner };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
