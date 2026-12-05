// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/runner.ts
// Responsibility:   moduł uruchamia i prowadzi proces agenta w tle: startuje go w nowej grupie procesu ze środowiskiem z kontekstu narzędzia, prowadzi pętlę pracy z Code CLI w trybie strumienia zdarzeń z przekazywaniem wiadomości skrzynki na wejście i zapisem zdarzeń do stanu, a także obsługuje znacznik zatrzymania, czas pracy i zamknięcie po bezczynności. Dla agenta z izolacją zdalną prowadzi Code CLI na celu SSH przez warstwę wykonania, po zapewnieniu jego obecności na hoście docelowym.
// Dependencies:     moduł korzysta z uruchamiania procesu potomnego, z funkcji systemu plików i ścieżek, z konwersji adresu pliku, z uśpienia i zegara systemowego, z typu zegara i źródła środowiska, z kluczy pamięci podręcznej, z obsługi błędów protokołu i blokady sesji oraz z konfiguracji i magazynu stanu agentów, z konfiguracji celu wykonania, z błędów warstwy wykonania oraz z sesji zdalnej agentów.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { spawn } from "node:child_process";
import { appendFileSync, closeSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sleep, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { inheritedCacheVariables } from "../../cache/keys.ts";
import { outputStyleVariableNames } from "../../output-styles/keys.ts";
import { RESUME_SESSION_LIVE_ELSEWHERE, SESSION_LIVE_ELSEWHERE_DETAIL, formatDaemonError } from "../../agents/daemon-protocol.ts";
import { lockRefusal } from "../../session/lock.ts";
import { agentsVariableNames, readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import { AgentStore, FILES, isoNow, processAlive, readJson, systemAccount, truncate, writeJson } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import { targetVariableNames } from "@danaco-code-cli/config/targets.ts";
import { TransportError } from "../../transport/index.ts";
import { openRemoteSession, remoteEnvironment } from "./remote.ts";
import type { RemoteDeps, RemoteSession } from "./remote.ts";
import { promoteQueued } from "./remote-queue.ts";
import type { RemoteStage, RemoteState } from "./store.ts";

/** Stała zawiera zmienne hosta przekazywane procesowi w tle, czyli listę dozwoloną. */
const INHERITED_ENV = ["PATH", "HOME", "USER", "LANG", "LC_ALL", "TMPDIR", "SSH_AUTH_SOCK"];

/** Stała zawiera ścieżkę modułu startowego procesu w tle, którym jest ten moduł uruchomiony jako program. */
const RUNNER_MAIN = fileURLToPath(import.meta.url);

/** Rodzaj sesji Code CLI agenta w zmiennej DANACO_CODE_CLI_SESSION_KIND: sesja w tle. */
const AGENT_SESSION_KIND = "bg";

/** Stała zawiera kod wyjścia klienta SSH, który oznacza niepowodzenie połączenia z hostem docelowym. */
const SSH_CONNECTION_FAILURE = 255;

/** Nazwa pliku ze strumieniem błędów procesu Code CLI. */
const CLI_STDERR = "stderr.log";

/**
 * Buduje środowisko procesu agenta w tle: ogranicza zmienne do listy dozwolonej uzupełnionej o
 * zmienne grup agentów i pamięci podręcznej, ustawia konto systemowe oraz znacznik procesu
 * podagenta. Dla agenta uruchamianego zdalnie lista dozwolona obejmuje także zmienne konfiguracji celu
 * wykonania DANACO_REMOTE_*.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param remote Wartość prawdziwa, gdy agent pracuje na celu zdalnym; domyślnie fałsz.
 * @returns Mapa zmiennych środowiskowych procesu agenta w tle.
 */
function runnerEnvironment(env: EnvSource, remote = false): Record<string, string> {
  const allowed = new Set([...INHERITED_ENV, ...agentsVariableNames(), ...outputStyleVariableNames(), ...inheritedCacheVariables(),...(remote ? targetVariableNames() : [])]);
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
 * @param remote Wartość prawdziwa, gdy agent pracuje na celu zdalnym; domyślnie fałsz.
 * @returns Identyfikator uruchomionego procesu.
 * @throws Błąd, gdy uruchomienie procesu nie zwróci identyfikatora.
 */
function launchRunner(directory: string, env: EnvSource, remote = false): number {
  const childEnv = prepareRunner(directory, env, remote);
  return spawnRunner(directory, childEnv);
}

/**
 * Zapisuje środowisko procesu agenta w tle w katalogu agenta bez uruchamiania procesu. Zapisane
 * środowisko pozwala uruchomić proces po zwolnieniu miejsca w kolejce agentów zdalnych.
 *
 * @param directory Katalog agenta.
 * @param env Źródło zmiennych środowiskowych.
 * @param remote Wartość prawdziwa, gdy agent pracuje na celu zdalnym; domyślnie fałsz.
 * @returns Środowisko zapisane w katalogu agenta.
 */
function prepareRunner(directory: string, env: EnvSource, remote = false): Record<string, string> {
  const childEnv = runnerEnvironment(env, remote);
  writeJson(join(directory, FILES.environment), childEnv);
  return childEnv;
}

/**
 * Uruchamia proces agenta w tle z wcześniej przygotowanym środowiskiem zapisanym w katalogu agenta.
 *
 * @param directory Katalog agenta z zapisanym środowiskiem.
 * @returns Identyfikator uruchomionego procesu.
 * @throws Błąd, gdy środowisko nie zostało zapisane albo uruchomienie procesu nie zwróci identyfikatora.
 */
function spawnQueuedRunner(directory: string): number {
  const childEnv = readRunnerEnvironment(directory);
  if (childEnv === null) throw new Error("the saved environment of the agent is missing");
  return spawnRunner(directory, childEnv);
}

/**
 * Uruchamia proces agenta w tle w nowej grupie procesu z podanym środowiskiem.
 *
 * @param directory Katalog agenta.
 * @param childEnv Środowisko procesu agenta w tle.
 * @returns Identyfikator uruchomionego procesu.
 * @throws Błąd, gdy uruchomienie procesu nie zwróci identyfikatora.
 */
function spawnRunner(directory: string, childEnv: Record<string, string>): number {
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
  readonly #remoteDeps: RemoteDeps;
  #remote: RemoteSession | undefined;
  #inflight: string[] = [];
  record: AgentRecord;
  lastEventAt: number;
  hadResult = false;
  turnResult: Record<string, unknown> | null = null;
  stopped = false;
  events = 0;
  #baseCost: number;

  /** Wiąże przebieg z magazynem, wpisem, ustawieniami, zegarem, środowiskiem procesu i zależnościami sesji zdalnej. */
  constructor(store: AgentStore, record: AgentRecord, settings: AgentsSettings, clock: Clock, env: EnvSource, remoteDeps: RemoteDeps = {}) {
    this.#remoteDeps = remoteDeps;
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
      this.#inflight = [];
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
    const local = { ...runnerEnvironment(this.#env, this.record.remote === true), DANACO_AGENT_NUMBER: String(this.record.number), DANACO_CODE_CLI_SESSION_KIND: AGENT_SESSION_KIND, ...parent };
    return this.record.remote === true ? remoteEnvironment(local) : local;
  }

  /**
   * Uruchamia Code CLI na celu zdalnym przez warstwę wykonania i pracuje do zakończenia procesu
   * zdalnego; zwraca kod wyjścia. Przed pierwszym uruchomieniem zapewnia obecność Code CLI na hoście
   * docelowym. Wiadomości skrzynki oczekujące w chwili startu trafiają na wejście procesu zdalnego
   * jako całość; wiadomości późniejsze uruchamiają kolejny przebieg ze wznowieniem sesji. Znacznik
   * zatrzymania albo upływ czasu pracy przerywają proces zdalny.
   *
   * @param args Argumenty Code CLI.
   * @returns Kod wyjścia procesu zdalnego albo wartość jeden, gdy proces zakończył się sygnałem.
   * @throws TargetConfigError, gdy konfiguracja celu jest niekompletna.
   * @throws TargetUnavailableError, gdy cel nie jest celem SSH.
   * @throws ProvisionError, gdy Code CLI jest nieobecny na hoście docelowym, a prowisjonowanie wyłączono albo zawiodło.
   * @throws TransportError, gdy połączenie z hostem docelowym nie zostało nawiązane.
   */
  async runRemoteProcess(args: string[]): Promise<number> {
    this.#remote ??= openRemoteSession(this.#env, this.#remoteDeps);
    const remote = this.#remote;
    this.noteRemote({ target: remote.label, stage: this.record.remoteState?.stage === "reconnecting" ? "reconnecting" : "connecting" });
    const binary = await remote.engine();
    this.noteRemote({ stage: "running", binaryPath: binary });
    const pending: string[] = [...this.#inflight];
    this.feedMailbox((text) => { pending.push(text); });
    this.#inflight = [...pending];
    const stderrPath = join(this.#directory, CLI_STDERR);
    writeFileSync(stderrPath, "", { mode: 0o600 });
    const abort = new AbortController();
    this.save({ processPid: null });
    const outcome = remote.spawn({
      argv: [binary, ...args],
      ...(remote.cwd !== undefined ? { cwd: remote.cwd } : {}),
      env: this.cliEnvironment(),
      stdin: pending.join(""),
      timeoutMs: this.#settings.WORK_TIME_S * 1000,
      signal: abort.signal,
      onLine: (stream, line) => {
        if (stream === "stderr") appendFileSync(stderrPath, line + "\n");
        else if (line.trim().length > 0) this.handleLine(line);
      },
    });
    let finished = false;
    const settled = outcome.then(() => { finished = true; }, () => { finished = true; });
    while (!finished) {
      if (this.#store.hasMarker(this.record.number, FILES.stopMarker)) {
        this.stopped = true;
        abort.abort();
        break;
      }
      await Promise.race([settled, sleep(this.#settings.IDLE_POLL_MS, this.#clock)]);
    }
    await settled;
    const result = await outcome;
    if (this.stopped) return 0;
    if (result.timedOut) return 1;
    if (result.exitCode === SSH_CONNECTION_FAILURE && !this.hadResult)
      throw new TransportError("ERR_TRANSPORT_CONNECT", "connection to the remote target failed: " + result.stderr.trim());
    return result.exitCode ?? 1;
  }

  /**
   * Zapisuje zmianę stanu zdalnego agenta w jego wpisie: nakłada zmiany na dotychczasowy stan, ustawia
   * czas zmiany i zachowuje pozostałe pola.
   *
   * @param changes Zmieniane pola stanu zdalnego.
   * @returns Wartość pusta po zapisaniu wpisu.
   */
  noteRemote(changes: Partial<Omit<RemoteState, "updatedAt">>): void {
    const base: RemoteState = this.record.remoteState ?? { target: "", stage: "connecting", binaryPath: "", reconnects: 0, lastError: "", updatedAt: "" };
    this.save({ remoteState: { ...base, ...changes, updatedAt: isoNow(this.#clock.now()) } });
  }

  /**
   * Ustawia końcowy etap stanu zdalnego, gdy agent pracuje na celu zdalnym; dla agenta lokalnego nie
   * wykonuje żadnej operacji.
   *
   * @param stage Końcowy etap połączenia.
   * @returns Wartość pusta po zapisaniu etapu.
   */
  finishRemote(stage: RemoteStage): void {
    if (this.record.remote === true) this.noteRemote({ stage });
  }

  /**
   * Uruchamia Code CLI na celu zdalnym ze wznawianiem po utracie połączenia. Utrata połączenia, w tym
   * jego przerwanie w trakcie tury, jest ponawiana do skonfigurowanej liczby razy z kontynuacją sesji
   * Code CLI agenta i ponownym przekazaniem wiadomości, na które agent nie zdążył odpowiedzieć. Błąd
   * prowisjonowania i błąd konfiguracji celu nie są ponawiane.
   *
   * @param buildArgs Funkcja budująca argumenty Code CLI dla bieżącego stanu sesji agenta.
   * @returns Kod wyjścia procesu zdalnego.
   * @throws Błąd ostatniej próby, gdy liczba wznowień została wyczerpana albo błąd nie podlega ponowieniu.
   */
  async runRemoteResumable(buildArgs: () => string[]): Promise<number> {
    const limit = this.#settings.REMOTE_RESUME_MAX;
    let attempts = 0;
    for (;;) {
      try {
        return await this.runRemoteProcess(buildArgs());
      } catch (failure) {
        if (!(failure instanceof TransportError) || failure.code === "ERR_TRANSPORT_TARGET_UNAVAILABLE" || attempts >= limit) throw failure;
        attempts += 1;
        this.noteRemote({ stage: "reconnecting", reconnects: (this.record.remoteState?.reconnects ?? 0) + 1, lastError: truncate(failure.message, this.#settings.ERROR_LIMIT) });
        await sleep(this.#settings.REMOTE_RESUME_DELAY_S * 1000, this.#clock);
        if (this.#store.hasMarker(this.record.number, FILES.stopMarker)) {
          this.stopped = true;
          return 0;
        }
      }
    }
  }

  /** Zwalnia zasoby sesji zdalnej, jeżeli przebieg ją otworzył. */
  async close(): Promise<void> {
    await this.#remote?.close();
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
 * @param remoteDeps Zależności sesji zdalnej dla agenta uruchamianego na celu zdalnym.
 * @returns Kod wyjścia procesu: zero po pomyślnym zakończeniu, wartość dodatnia przy błędzie albo braku danych wejściowych.
 */
async function runAgent(directory: string, env: EnvSource, clock: Clock = systemClock, remoteDeps: RemoteDeps = {}): Promise<number> {
  const settings = readAgentsSettings(env);
  const raw = readJson(join(directory, FILES.record));
  if (raw === null) return 2;
  const session = String(raw["sesja"] ?? "");
  const store = new AgentStore(settings, session, systemAccount(env));
  const initial = store.peek(Number(raw["nr"]));
  if (initial === null) return 2;
  const run = new AgentRun(store, { ...initial, runnerPid: process.pid }, settings, clock, env, remoteDeps);
  run.save({ state: "starting", endedAt: null, error: "" });
  try {
    while (run.mailboxPending()) {
      if (run.record.maxTurns > 0 && run.record.turns >= run.record.maxTurns) {
        run.save({ state: "finished", endedAt: isoNow(clock.now()) });
        run.finishRemote("finished");
        return 0;
      }
      const buildArgs = (): string[] => {
        const resume = run.record.cliSessionCreated && run.record.cliSession.length > 0;
        return [...settings.CLI_ARGS, ...(resume ? ["--resume", run.record.cliSession] : ["--session-id", run.record.id])];
      };
      run.save({ modelAccount: "gateway", state: "working" });
      run.hadResult = false;
      run.turnResult = null;
      const code = run.record.remote === true ? await run.runRemoteResumable(buildArgs) : await run.runProcess(buildArgs());
      if (run.stopped) {
        run.save({ state: "stopped", endedAt: isoNow(clock.now()) });
        run.finishRemote("stopped");
        return 0;
      }
      if (code !== 0 && !run.hadResult) throw new Error(run.exitFailure(code));
      if (!run.mailboxPending()) {
        run.save({ endedAt: isoNow(clock.now()) });
        await sleep(settings.MAILBOX_RECHECK_MS, clock);
      }
    }
    run.finishRemote("finished");
    return 0;
  } catch (failure) {
    const message = failure instanceof Error ? failure.name + ": " + failure.message : String(failure);
    run.save({ state: "error", error: truncate(message, settings.ERROR_LIMIT), endedAt: isoNow(clock.now()) });
    run.finishRemote("failed");
    return 1;
  } finally {
    await run.close();
    if (run.record.remote === true) promoteQueued(store, settings, clock.now(), spawnQueuedRunner);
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

export { AgentRun, RUNNER_MAIN, eventDescription, launchRunner, main, prepareRunner, readRunnerEnvironment, runAgent, runnerEnvironment, spawnQueuedRunner, spawnRunner, stopAgent, terminateRunner };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
