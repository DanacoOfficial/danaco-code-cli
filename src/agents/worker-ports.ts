// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł portów uchwytu workera. Odpowiada za kontrakty, przez które uchwyt sięga do świata
// zewnętrznego: terminal workera, kanał rendezvous, sondy procesu, magazyn stanu zadania i
// przygotowanie uruchomienia, oraz za systemowe sondy procesu i terminal uruchamiany wprost.

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { JobState } from "./job-state.ts";
import type { Dispatch } from "./daemon-protocol.ts";
import type { InteractiveMark } from "./roster.ts";

// --- Terminal workera ---
/** Subskrypcja, którą można zwolnić. */
interface Disposable {
  dispose(): void;
}

/** Zdarzenie zakończenia procesu terminala: kod, sygnał i błędy wypisane przez host terminala. */
interface TerminalExit {
  exitCode: number | null;
  signal?: string;
  hostStderr?: string;
}

/** Terminal workera: wejście, rozmiar, sygnały i strumień wyjścia. */
interface TerminalPort {
  pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal: string): void;
  dispose(): void;
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (exit: TerminalExit) => void): Disposable;
}

/** Parametry uruchomienia terminala: rozmiar, katalog, środowisko i gniazdo terminala. */
interface TerminalOptions {
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
  ptySock: string;
  short: string;
  ptyAuth: string;
}

/** Uruchamia proces workera w terminalu; błąd uruchomienia rzuca z kodem systemowym. */
type SpawnTerminal = (command: string, args: string[], options: TerminalOptions) => TerminalPort;

/** Parametry dołączenia do terminala działającego workera. */
interface AttachOptions {
  short: string;
  procStart?: string;
  auth?: string;
  onAuthRequired?: () => void;
}

/** Dołącza do terminala workera, który już działa pod wskazanym gniazdem. */
type AttachTerminal = (ptySock: string, pid: number, options: AttachOptions) => TerminalPort;

// --- Kanał rendezvous ---
/** Komunikat workera odbierany kanałem rendezvous. */
type RendezvousMessage =
  | { type: "heartbeat" | "auth-rejected" | "reply-rejected" | "repaint-done" }
  | { type: "done"; outcome: string }
  | { type: "state"; patch: Record<string, unknown> }
  | { type: "detach-request"; msg: string; broadcast?: boolean }
  | { type: "interactive-mark"; mark: InteractiveMark | undefined };

/** Polecenie nadzorcy wysyłane do workera kanałem rendezvous. */
type RendezvousCommand =
  | { type: "shutdown" | "repaint" }
  | { type: "reply"; text: string; nextTurn?: boolean }
  | { type: "attacher-caps"; caps: unknown };

/** Klient rendezvous: wysyłka polecenia i zamknięcie połączenia. */
interface RendezvousPort {
  send(command: RendezvousCommand): boolean;
  close(): void;
}

/** Obsługa zdarzeń rendezvous: komunikat, zerwanie połączenia i nawiązanie połączenia. */
interface RendezvousHandlers {
  onMessage(message: RendezvousMessage): void;
  onDisconnect(): void;
  onConnect(): void;
}

/** Łączy się z gniazdem rendezvous workera, uwierzytelniając się podanym znacznikiem. */
type ConnectRendezvous = (
  sockPath: string,
  handlers: RendezvousHandlers,
  auth: string | undefined,
) => RendezvousPort;

// --- Sondy procesu ---
/** Wynik sondy procesu: żyje, zniknął albo nie da się ustalić. */
type ProcessProbe = "alive" | "gone" | "unknown";

/** Sondy i sygnały procesu workera. */
interface ProcessPort {
  probe(pid: number): ProcessProbe;
  startTime(pid: number): Promise<string | undefined>;
  startTimeNow(pid: number): string | undefined;
  signal(pid: number, signal: string): boolean;
  signalGroup(pid: number, signal: string): boolean;
  exitedUnreaped(pid: number): Promise<boolean>;
}

/** Zwraca kod błędu systemowego albo `undefined`, gdy błąd go nie niesie. */
function errorCode(failure: unknown): string | undefined {
  if (typeof failure !== "object" || failure === null || !("code" in failure)) return undefined;
  return typeof failure.code === "string" ? failure.code : undefined;
}

/** Rozkłada wiersz `/proc/<pid>/stat` na pola po nazwie procesu; błędny wiersz daje listę pustą. */
function statFields(text: string): string[] {
  const end = text.lastIndexOf(")");
  return end === -1 ? [] : text.slice(end + 2).trim().split(" ");
}

/** Odczytuje czas startu procesu z wiersza stanu: pole dwudzieste drugie w tyknięciach zegara. */
function startTimeFromStat(text: string): string | undefined {
  return statFields(text)[19] || undefined;
}

/** Wysyła sygnał; zwraca, czy system przyjął wywołanie. */
function sendSignal(target: number, signal: string): boolean {
  try {
    process.kill(target, signal);
    return true;
  } catch {
    return false;
  }
}

/** Sondy procesu oparte na systemie plików `/proc` i sygnałach systemowych. */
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

// --- Magazyn stanu zadania ---
/** Tryb przygotowania katalogu zadania: utworzyć albo wymagać, żeby już istniał. */
type DirectoryMode = "create" | "mustExist";

/** Magazyn stanu zadania widziany przez uchwyt workera. */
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

// --- Przygotowanie uruchomienia ---
/** Polecenie uruchamiające worker: plik wykonywalny i argumenty poprzedzające. */
interface LaunchCommand {
  command: string;
  prefixArgs: string[];
}

/** Ścieżki workera: katalog zadania, gniazdo rendezvous i gniazdo terminala. */
interface WorkerPaths {
  jobDirectory: string;
  rendezvousSock: string;
  ptySock: string;
}

/** Znaczniki uwierzytelniające gniazda workera: rendezvous i terminal. */
interface SocketAuth {
  rvAuth: string;
  ptyAuth: string;
}

/** Dane wejściowe środowiska workera: zlecenie, ścieżki, uwierzytelnienie i cechy wznowienia. */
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

/** Wynik wyszukania transkryptu sesji: czy ma wiadomości i gdzie leży. */
interface TranscriptLookup {
  hasMessages: boolean;
  path: string;
}

/** Przygotowanie uruchomienia: ścieżki, polecenie, środowisko i sprawdzenia przed startem. */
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

/** Sonda i sprzątanie gniazda terminala workera, którego pid nie da się potwierdzić. */
interface SocketPort {
  alive(sock: string): Promise<boolean>;
  kill(sock: string): Promise<boolean>;
}

/** Wstrzymania ponownego uruchamiania wynikające z bramy i z profilu logowania. */
interface HoldsPort {
  gateway(dispatch: Dispatch): boolean;
  signIn(dispatch: Dispatch, short: string): boolean;
  hostManaged(dispatch: Dispatch): boolean;
  reattachEnv(job: JobState): Record<string, string> | undefined;
  replWaiting(replPid: number, short: string): Promise<boolean>;
}

// --- Terminal uruchamiany wprost ---
/** Proces z terminalem zwracany przez środowisko uruchomieniowe. */
interface TerminalProcess {
  pid: number;
  exited: Promise<number>;
  signalCode: string | null;
  kill(signal?: string): void;
  terminal?: { write(data: string): void; resize(cols: number, rows: number): void; close(): void };
}

/**
 * Uruchamia proces workera w terminalu należącym do nadzorcy. Wyjście terminala trafia do
 * słuchaczy jako tekst; zakończenie procesu zgłasza kod i sygnał, po czym zamyka terminal.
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
