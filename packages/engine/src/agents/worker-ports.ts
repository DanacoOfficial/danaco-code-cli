// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/worker-ports.ts
// Responsibility:   moduł definiuje porty, przez które uchwyt procesu roboczego korzysta z otoczenia, to jest pseudoterminala, kanału spotkaniowego, sond procesu oraz magazynu stanu zadania, co pozwala sprawdzać logikę uchwytu niezależnie od systemu. Moduł dostarcza także implementacje oparte na systemie plików `/proc` oraz sygnałach procesu.
// Dependencies:     operacje odczytu plików z bibliotek standardowych; typ stanu zadania, typ komunikatu wysyłkowego oraz typ znacznika interaktywnego z modułów sektora agentów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { JobState } from "./job-state.ts";
import type { Dispatch } from "./daemon-protocol.ts";
import type { InteractiveMark } from "./roster.ts";

/** To zasób udostępniający operację zwolnienia. */
interface Disposable {
  dispose(): void;
}

/** To opis zakończenia terminala: kod wyjścia, opcjonalny sygnał oraz opcjonalne wyjście błędu hosta. */
interface TerminalExit {
  exitCode: number | null;
  signal?: string;
  hostStderr?: string;
}

/** To port pseudoterminala: identyfikator procesu, zapis, zmiana rozmiaru, sygnał, zwolnienie oraz nasłuch danych i zakończenia. */
interface TerminalPort {
  pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal: string): void;
  dispose(): void;
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (exit: TerminalExit) => void): Disposable;
}

/** To opcje utworzenia pseudoterminala: rozmiar, katalog roboczy, środowisko, gniazdo oraz dane uwierzytelniające. */
interface TerminalOptions {
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
  ptySock: string;
  short: string;
  ptyAuth: string;
}

/** To funkcja tworząca nowy pseudoterminal dla polecenia z argumentami i opcjami. */
type SpawnTerminal = (command: string, args: string[], options: TerminalOptions) => TerminalPort;

/** To opcje dołączenia do istniejącego pseudoterminala: identyfikator zadania, czas startu, dane uwierzytelniające oraz obsługa żądania uwierzytelnienia. */
interface AttachOptions {
  short: string;
  procStart?: string;
  auth?: string;
  onAuthRequired?: () => void;
}

/** To funkcja dołączająca do istniejącego pseudoterminala wskazanego gniazdem i identyfikatorem procesu. */
type AttachTerminal = (ptySock: string, pid: number, options: AttachOptions) => TerminalPort;

/** To komunikat kanału spotkaniowego od procesu roboczego do nadzorcy. */
type RendezvousMessage =
  | { type: "heartbeat" | "auth-rejected" | "reply-rejected" | "repaint-done" }
  | { type: "done"; outcome: string }
  | { type: "state"; patch: Record<string, unknown> }
  | { type: "detach-request"; msg: string; broadcast?: boolean }
  | { type: "interactive-mark"; mark: InteractiveMark | undefined };

/** To polecenie kanału spotkaniowego od nadzorcy do procesu roboczego. */
type RendezvousCommand =
  | { type: "shutdown" | "repaint" }
  | { type: "reply"; text: string; nextTurn?: boolean }
  | { type: "attacher-caps"; caps: unknown };

/** To port kanału spotkaniowego udostępniający wysyłkę polecenia oraz zamknięcie kanału. */
interface RendezvousPort {
  send(command: RendezvousCommand): boolean;
  close(): void;
}

/** To zestaw obsług kanału spotkaniowego: komunikat, rozłączenie oraz nawiązanie połączenia. */
interface RendezvousHandlers {
  onMessage(message: RendezvousMessage): void;
  onDisconnect(): void;
  onConnect(): void;
}

/** To funkcja nawiązująca połączenie kanału spotkaniowego z zestawem obsług oraz danymi uwierzytelniającymi. */
type ConnectRendezvous = (
  sockPath: string,
  handlers: RendezvousHandlers,
  auth: string | undefined,
) => RendezvousPort;

/** Wynik sondy procesu: proces żywy, zakończony albo o nieustalonym stanie. */
type ProcessProbe = "alive" | "gone" | "unknown";

/** To port procesu: sonda stanu, czas startu, wysyłka sygnału do procesu i grupy oraz wykrycie procesu zombie. */
interface ProcessPort {
  probe(pid: number): ProcessProbe;
  startTime(pid: number): Promise<string | undefined>;
  startTimeNow(pid: number): string | undefined;
  signal(pid: number, signal: string): boolean;
  signalGroup(pid: number, signal: string): boolean;
  exitedUnreaped(pid: number): Promise<boolean>;
}

/**
 * Wydobywa kod błędu z wartości błędu, jeśli jest nią obiekt z polem kodu typu łańcuch znaków.
 *
 * @param failure Wartość błędu podlegająca analizie.
 * @returns Kod błędu albo wartość undefined, gdy wartość nie zawiera kodu w postaci łańcucha znaków.
 */
function errorCode(failure: unknown): string | undefined {
  if (typeof failure !== "object" || failure === null || !("code" in failure)) return undefined;
  return typeof failure.code === "string" ? failure.code : undefined;
}

/**
 * Rozdziela pola wiersza stanu procesu. Nazwa procesu może zawierać spacje, dlatego pola liczone są
 * od końca nazwy ujętej w nawias.
 */
function statFields(text: string): string[] {
  const end = text.lastIndexOf(")");
  return end === -1 ? [] : text.slice(end + 2).trim().split(" ");
}

/**
 * Wydobywa czas startu procesu z wiersza stanu. Czas startu stanowi dwudzieste drugie pole wiersza,
 * wyrażone w jednostkach zegara systemowego.
 *
 * @param text Treść wiersza stanu procesu.
 * @returns Czas startu procesu albo wartość undefined, gdy pole jest niedostępne.
 */
function startTimeFromStat(text: string): string | undefined {
  return statFields(text)[19] || undefined;
}

function sendSignal(target: number, signal: string): boolean {
  try {
    process.kill(target, signal);
    return true;
  } catch {
    return false;
  }
}

/** To implementacja portu procesu oparta na systemie plików `/proc` oraz sygnałach procesu. */
const systemProcessPort: ProcessPort = {
  probe(pid) {
    try {
      process.kill(pid, 0);
      return "alive";
    } catch (failure) {
      const code = errorCode(failure);
      return code === "ESRCH" || code === "EPERM" ? "gone" : "unknown";
    }
  },
  async startTime(pid) {
    try {
      return startTimeFromStat(await readFile("/proc/" + pid + "/stat", "utf8"));
    } catch {
      return undefined;
    }
  },
  startTimeNow(pid) {
    try {
      return startTimeFromStat(readFileSync("/proc/" + pid + "/stat", "utf8"));
    } catch {
      return undefined;
    }
  },
  signal: (pid, signal) => sendSignal(pid, signal),
  signalGroup: (pid, signal) => sendSignal(-pid, signal),
  async exitedUnreaped(pid) {
    try {
      const state = statFields(await readFile("/proc/" + pid + "/stat", "utf8"))[0];
      return state === "Z" || state === "X";
    } catch {
      return false;
    }
  },
};

/** To tryb obsługi katalogu zadania: utworzenie katalogu albo wymaganie jego istnienia. */
type DirectoryMode = "create" | "mustExist";

/** To magazyn stanu zadania: odczyt, zapis, zapewnienie katalogu, odczyt przyczyny i szczegółu zakończenia oraz zbiór przypiętych zadań. */
interface JobStore {
  read(short: string): Promise<JobState | null>;
  readStrict(short: string): Promise<JobState | null>;
  write(short: string, job: JobState): Promise<void>;
  ensureDirectory(short: string, mode: DirectoryMode): Promise<void>;
  takeExitCause(short: string): string | undefined;
  takeExitDetail(short: string, cause: string): string | undefined;
  clearExitCause(short: string): void;
  pinned(): Promise<ReadonlySet<string>>;
}

/** To polecenie uruchomienia procesu roboczego: polecenie oraz argumenty poprzedzające. */
interface LaunchCommand {
  command: string;
  prefixArgs: string[];
}

/** To ścieżki procesu roboczego: katalog zadania oraz gniazda kanału spotkaniowego i pseudoterminala. */
interface WorkerPaths {
  jobDirectory: string;
  rendezvousSock: string;
  ptySock: string;
}

/** To dane uwierzytelniające gniazd: klucz kanału spotkaniowego oraz klucz pseudoterminala. */
interface SocketAuth {
  rvAuth: string;
  ptyAuth: string;
}

/** To zestaw wejściowy budowy środowiska procesu roboczego, obejmujący wysyłkę, ścieżki, uwierzytelnienie oraz znaczniki stanu. */
interface EnvironmentInput {
  dispatch: Dispatch;
  paths: WorkerPaths;
  auth: SocketAuth;
  reattachEnv: Record<string, string> | undefined;
  resumeInterruptedTurn: boolean;
  interactiveLineage: boolean;
  postClearRespawn: boolean;
  settledRow: boolean;
}

/** To wynik wyszukania transkryptu: znacznik obecności wiadomości, ścieżka oraz opcjonalny identyfikator procesu trzymającego blokadę katalogu sesji. */
interface TranscriptLookup {
  hasMessages: boolean;
  path: string;
  /** To identyfikator żywego procesu trzymającego blokadę `session.lock` katalogu sesji. */
  holderPid?: number;
}

/** To port uruchomienia procesu roboczego: ścieżki, wrapper, polecenie, środowisko, wyszukanie transkryptu oraz kontrole otoczenia. */
interface LaunchPort {
  paths(short: string): WorkerPaths;
  wrapper(): string | undefined;
  refusal(): string | undefined;
  command(dispatch: Dispatch): LaunchCommand;
  environment(input: EnvironmentInput): Promise<Record<string, string>>;
  findTranscript(sessionId: string, cwd: string, job: JobState | null): Promise<TranscriptLookup>;
  prepareSockets(short: string): Promise<void>;
  directoryExists(path: string): Promise<boolean>;
  directoryExistsNow(path: string): boolean;
  binaryExists(): Promise<boolean>;
  lowMemory(): boolean;
  secretNames(): readonly string[];
}

/** To port gniazda: sprawdzenie żywotności gniazda oraz jego zakończenie. */
interface SocketPort {
  alive(sock: string): Promise<boolean>;
  kill(sock: string): Promise<boolean>;
}

/** To port stanów utrzymywanych: dostęp do bramy, logowania, zarządzania przez host, środowiska ponownego dołączenia oraz oczekiwania powloki. */
interface HoldsPort {
  gateway(dispatch: Dispatch): boolean;
  signIn(dispatch: Dispatch, short: string): boolean;
  hostManaged(dispatch: Dispatch): boolean;
  reattachEnv(job: JobState): Record<string, string> | undefined;
  replWaiting(replPid: number, short: string): Promise<boolean>;
}

/** To proces terminala: identyfikator procesu, obietnica zakończenia, kod sygnału, zakończenie oraz opcjonalny terminal. */
interface TerminalProcess {
  pid: number;
  exited: Promise<number>;
  signalCode: string | null;
  kill(signal?: string): void;
  terminal?: { write(data: string): void; resize(cols: number, rows: number): void; close(): void };
}

/**
 * Tworzy pseudoterminal bezpośrednio dla polecenia. Wyjście pseudoterminala trafia do odbiorców
 * jako tekst, a po zakończeniu procesu terminal zostaje zamknięty.
 */
const spawnDirectTerminal: SpawnTerminal = (command, args, options) => {
  const dataListeners = new Set<(data: string) => void>();
  const exitListeners = new Set<(exit: TerminalExit) => void>();
  const decoder = new TextDecoder();
  const child = Bun.spawn([command, ...args], {
    cwd: options.cwd,
    env: options.env,
    terminal: {
      cols: options.cols,
      rows: options.rows,
      data(_terminal: unknown, chunk: Uint8Array) {
        const text = decoder.decode(chunk, { stream: true });
        for (const listener of dataListeners) listener(text);
      },
    },
  } as never) as unknown as TerminalProcess;
  void child.exited.then((exitCode) => {
    const signal = child.signalCode ?? undefined;
    const exit: TerminalExit = signal === undefined ? { exitCode } : { exitCode, signal };
    for (const listener of exitListeners) listener(exit);
    child.terminal?.close();
  });
  return {
    pid: child.pid,
    write: (data) => child.terminal?.write(data),
    resize: (cols, rows) => child.terminal?.resize(cols, rows),
    kill: (signal) => child.kill(signal),
    dispose: () => {
      dataListeners.clear();
      exitListeners.clear();
    },
    onData(listener) {
      dataListeners.add(listener);
      return { dispose: () => void dataListeners.delete(listener) };
    },
    onExit(listener) {
      exitListeners.add(listener);
      return { dispose: () => void exitListeners.delete(listener) };
    },
  };
};

export { errorCode, startTimeFromStat, systemProcessPort, spawnDirectTerminal };
export type {
  Disposable,
  TerminalExit,
  TerminalPort,
  TerminalOptions,
  SpawnTerminal,
  AttachOptions,
  AttachTerminal,
  RendezvousMessage,
  RendezvousCommand,
  RendezvousPort,
  RendezvousHandlers,
  ConnectRendezvous,
  ProcessProbe,
  ProcessPort,
  DirectoryMode,
  JobStore,
  LaunchCommand,
  WorkerPaths,
  SocketAuth,
  EnvironmentInput,
  TranscriptLookup,
  LaunchPort,
  SocketPort,
  HoldsPort,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
