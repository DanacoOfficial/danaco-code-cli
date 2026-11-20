// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-loops.
//
// Odpowiedzialność: moduł realizuje procesy działające w tle trybu pracy — obserwator transkryptu,
// nadzorcę oraz debuger. Operacje czasu, plików, blokad, sygnałów i uruchamiania procesów
// odłączonych realizowane są przez porty, dzięki czemu pętle można wykonywać na czasie wirtualnym.
//
// Zależności: biblioteka standardowa node:path, moduł python-format oraz moduły work-mode commands,
// command-queue, event-loops-settings, python-digits, python-io, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { join } from "node:path";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonSplit } from "../python-format.ts";
import type { CommandCatalog } from "./commands.ts";
import type { QueueEntry } from "./command-queue.ts";
import type { LoopSettings } from "./event-loops-settings.ts";
import { pythonIntOrNull } from "./python-digits.ts";
import { isOsError, osErrorName } from "./python-io.ts";
import { pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";
import { safeSession } from "./state.ts";

const PASSWORD_COMMAND = new RegExp(`(?:^[${PYTHON_SPACE_CLASS}]*|<command-name>[${PYTHON_SPACE_CLASS}]*)/(?:[${PYTHON_WORD_CLASS}.-]+:)?(?:auth|password|has[lł]o)(?![${PYTHON_WORD_CLASS}])`, "iu");

/** Rodzaj procesu odłączonego uruchamianego w tle. */
type DetachedKind = "observer" | "nadzor" | "debug" | "dorazna" | "weryfikator";

/** Plik blokady procesu: trzymanie blokady trwa do `close`. */
interface LockFile {
  readonly path: string;
  tryLock(): boolean;
  claim(text: string): void;
  close(): void;
}

/** Port operacji systemowych pętli procesów w tle: czas, pliki, blokady, sygnały i katalog stanu. */
interface LoopSystem {
  monotonic(): number;
  sleep(seconds: number): Promise<void>;
  isFile(path: string): boolean;
  fileSize(path: string): number;
  readRange(path: string, offset: number, length: number): Buffer;
  pathExists(path: string): boolean;
  readText(path: string): string;
  kill(pid: number, signal: "SIGTERM"): void;
  openLock(path: string): LockFile;
  prepareStateDirectory(directory: string): void;
}

/** Port operacji na procesie klienta: wyznaczanie identyfikatora oraz przerywanie i wznawianie tury. */
interface ObserverProcesses {
  pidClient(): number | null;
  interruptTurn(client: number | null): boolean;
  resumeTurn(client: number | null, text: string, session: string): boolean;
  rowCommands(pid: number): string;
}

/** Port odczytu transkryptu: wiadomości kolejki, stan oczekiwania na narzędzie i przerwanie tury. */
interface TranscriptView {
  messages(path: string): QueueEntry[];
  lastsTool(path: string): boolean;
  interruptedTurn(path: string): string | null;
}

/** Uruchamia ten sam program w osobnym procesie niezależnym od hooka i klienta. */
interface DetachedLauncher {
  launch(kind: DetachedKind, event: PyDict, client: number | null): void | Promise<void>;
}

/** Port magazynu stanu pętli: katalog stanu oraz odczyt stanu sesji. */
interface LoopStore {
  readonly katalog: string;
  load(session: string): PyDict;
}

/** Pętla procesu w tle wykonywana na zdarzeniu, kliencie oraz stanie sesji. */
type ProcessLoop = (event: PyDict, client: number | null, store: LoopStore, session: string, diagnostics: (text: string) => void) => number | Promise<number>;

/** Zbiorcze zależności pętli procesów w tle łączące porty systemu, procesów, transkryptu i launchera. */
interface LoopDeps {
  readonly pid: number;
  readonly settings: LoopSettings;
  readonly system: LoopSystem;
  readonly processes: ObserverProcesses;
  readonly transcripts: TranscriptView;
  readonly launcher: DetachedLauncher;
  readonly catalog: Pick<CommandCatalog, "recognize">;
  readonly diagnostics: (description: string) => void;
  readonly openStore: () => LoopStore;
  readonly resumeText: () => string;
  readonly supervisorProcess: () => boolean;
  readonly supervisorLoop: ProcessLoop;
  readonly debuggerLoop: ProcessLoop;
}

/**
 * Składa reprezentację tekstową wartości opcjonalnej zgodną z zapisem środowiska wykonawczego Python.
 *
 * @param value Liczba albo wartość pusta.
 * @returns Tekstowa reprezentacja liczby albo oznaczenie braku wartości.
 */
function pyOptional(value: number | null): string {
  return value === null ? "None" : String(value);
}

/**
 * Składa reprezentację tekstową wartości logicznej zgodną z zapisem środowiska wykonawczego Python.
 *
 * @param value Wartość logiczna.
 * @returns Tekstowa reprezentacja wartości logicznej.
 */
function pyBool(value: boolean): string {
  return value ? "True" : "False";
}

const ERRNO_TEXT: Readonly<Record<string, string>> = {
  ENOENT: "No such file or directory",
  EACCES: "Permission denied",
  EPERM: "Operation not permitted",
  EAGAIN: "Resource temporarily unavailable",
  ENOSPC: "No space left on device",
  EMFILE: "Too many open files",
  EROFS: "Read-only file system",
  EEXIST: "File exists",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory",
};

/**
 * Składa reprezentację tekstową błędu systemu operacyjnego zgodną z zapisem `repr` wyjątku; opis
 * tekstowy jest dostępny wyłącznie dla najczęstszych kodów błędów.
 *
 * @param failure Przechwycony błąd systemu operacyjnego.
 * @returns Tekstowa reprezentacja błędu z nazwą, numerem oraz opisem.
 */
function reprOsError(failure: unknown): string {
  const error = failure as NodeJS.ErrnoException;
  const code = typeof error.code === "string" ? error.code : "";
  const number = typeof error.errno === "number" ? Math.abs(error.errno) : 0;
  const text = ERRNO_TEXT[code] ?? error.message;
  const name = code === "EAGAIN" ? "BlockingIOError" : osErrorName(failure);
  return `${name}(${number}, '${text}')`;
}

function endObserver(deps: LoopDeps, reason: string): number {
  deps.diagnostics(`obserwator konczy: ${reason}`);
  return 0;
}

function openProcessLock(deps: LoopDeps, store: LoopStore, session: string, name: string): LockFile {
  deps.system.prepareStateDirectory(store.katalog);
  return deps.system.openLock(join(store.katalog, `${name}-${session}.blokada`));
}

/**
 * Zajmuje blokadę obserwatora. Obserwatora zmarłego klienta (sesja wznowiona w nowym procesie)
 * zatrzymuje, żeby nie czekać, aż sam zauważy brak klienta, a obserwatora żyjącego klienta
 * zostawia, bo dwa procesy klienta jednej sesji nie mogą sobie odbierać obserwatora.
 */
async function lockFree(deps: LoopDeps, lock: LockFile, client: number | null): Promise<boolean> {
  if (lock.tryLock()) return true;
  const claimed = ((): [number, number] | null => {
    try {
      const tokens = pythonSplit(deps.system.readText(lock.path)).slice(0, 2);
      if (tokens.length < 2) return null;
      const [observer, theirClient] = tokens.map((token) => pythonIntOrNull(token));
      return observer === null || theirClient === null || observer === undefined || theirClient === undefined ? null : [Number(observer), Number(theirClient)];
    } catch (failure) {
      if (isOsError(failure)) return null;
      throw failure;
    }
  })();
  if (claimed === null) return false;
  const [observer, theirClient] = claimed;
  if (!client || theirClient === client || deps.system.pathExists(`/proc/${theirClient}`)) return false;
  const row = deps.processes.rowCommands(observer);
  if (!deps.settings.commandMarkers.some((marker) => row.includes(marker))) return false;
  try {
    deps.system.kill(observer, "SIGTERM");
  } catch (failure) {
    if (isOsError(failure)) return false;
    throw failure;
  }
  const deadline = deps.system.monotonic() + deps.settings.takeoverDeadline;
  while (deps.system.monotonic() < deadline) {
    await deps.system.sleep(deps.settings.takeoverPoll);
    if (lock.tryLock()) return true;
  }
  return false;
}

/**
 * Obserwator przerywa turę agenta, gdy klient zapisze nową wiadomość Danaco Official, i wznawia pracę
 * ciągłą po przerwaniu, którego nikt nie podjął. Zwraca zawsze zero: powód końca trafia do diagnostyki.
 */
async function handleObserver(deps: LoopDeps, event: PyDict, clientArgument: number | null = null): Promise<number> {
  if (pyTruthy(event["agent_id"])) return endObserver(deps, "agent poboczny");
  const path = event["transcript_path"];
  const session = safeSession(event["session_id"]);
  const store = deps.openStore();
  if (!pyTruthy(path)) return endObserver(deps, "brak sciezki transkryptu");
  const transcript = pyStr(path);
  const client = clientArgument || deps.processes.pidClient();
  const { system, settings } = deps;
  const lock = openProcessLock(deps, store, session, "obserwator");
  try {
    if (!lock.tryLock()) return endObserver(deps, "obserwator juz dziala");
    const waitUntil = system.monotonic() + settings.transcriptWait;
    while (!system.isFile(transcript)) {
      if (system.monotonic() > waitUntil) return endObserver(deps, "transkrypt nie powstal");
      await system.sleep(settings.observerInterval);
    }
    const seen = new Set(deps.transcripts.messages(transcript).map((entry) => entry.klucz));
    const toInterrupt = new Map<string, number>();
    let lastAttempt = 0;
    let interruptedAt: number | null = null;
    const resumed = new Set<string>();
    let consumed = system.fileSize(transcript);
    lock.claim(`${deps.pid} ${client || 0}\n`);
    deps.diagnostics(`obserwator start klient=${pyOptional(client)} transkrypt=${transcript}`);
    let lastChange = system.monotonic();
    for (;;) {
      await system.sleep(settings.observerInterval);
      const now = system.monotonic();
      let size: number;
      try {
        size = system.fileSize(transcript);
      } catch (failure) {
        if (isOsError(failure)) return endObserver(deps, "transkrypt zniknal");
        throw failure;
      }
      if (size !== consumed) {
        lastChange = now;
        if (size < consumed) consumed = 0;
        const fresh = system.readRange(transcript, consumed, size - consumed);
        const lineEnd = fresh.lastIndexOf(0x0a) + 1;
        consumed += lineEnd;
        const complete = fresh.subarray(0, lineEnd);
        if (complete.includes("[Request interrupted by user")) interruptedAt = now;
        if (complete.includes('"queue-operation"')) {
          const entries = deps.transcripts.messages(transcript);
          let appeared = entries.filter((entry) => entry.oczekuje && !seen.has(entry.klucz));
          for (const entry of entries) seen.add(entry.klucz);
          if (appeared.length > 0) {
            appeared = appeared.filter((entry) => deps.catalog.recognize(entry.tresc).pairs.length === 0 && !PASSWORD_COMMAND.test(entry.tresc));
          }
          if (settings.interrupt) for (const entry of appeared) toInterrupt.set(entry.klucz, now);
        }
      } else if (now - lastChange > settings.idleness) {
        return endObserver(deps, "bezczynnosc");
      }
      if (toInterrupt.size > 0 && now - Math.min(...toInterrupt.values()) >= settings.interruptionDelay && now - lastAttempt >= settings.interruptionRetry) {
        lastAttempt = now;
        const waiting = new Set(deps.transcripts.messages(transcript).filter((entry) => entry.oczekuje).map((entry) => entry.klucz));
        for (const key of [...toInterrupt.keys()].filter((candidate) => !waiting.has(candidate))) {
          toInterrupt.delete(key);
          deps.diagnostics("nowa wiadomosc: klient przekazal ja sam, bez przerwania");
        }
        if (toInterrupt.size > 0 && deps.transcripts.lastsTool(transcript)) {
          deps.diagnostics(`nowa wiadomosc: przerwanie tury=${pyBool(deps.processes.interruptTurn(client))}`);
          toInterrupt.clear();
        }
      }
      if (interruptedAt !== null && settings.resumeAfter && now - lastChange >= settings.resumeAfter) {
        interruptedAt = null;
        const marker = deps.transcripts.interruptedTurn(transcript);
        const working = pyTruthy((store.load(session)["praca"] as PyDict)["wlaczona"]);
        if (marker && !resumed.has(marker) && working && !deps.transcripts.messages(transcript).some((entry) => entry.oczekuje)) {
          resumed.add(marker);
          const sessionText = pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : "";
          deps.diagnostics(`przerwana tura bez kontynuacji: wznowienie=${pyBool(deps.processes.resumeTurn(client, deps.resumeText(), sessionText))}`);
        }
      }
      if (client && !system.pathExists(`/proc/${client}`)) return endObserver(deps, "klient zniknal");
    }
  } finally {
    lock.close();
  }
}

/** Wspólny początek procesu w tle: jedna blokada na sesję, zapis identyfikatorów i pętla procesu. */
async function handleProcess(deps: LoopDeps, event: PyDict, clientArgument: number | null, name: DetachedKind, loop: ProcessLoop): Promise<number> {
  const session = safeSession(event["session_id"]);
  const store = deps.openStore();
  const client = clientArgument || deps.processes.pidClient();
  const lock = openProcessLock(deps, store, session, name);
  try {
    if (!lock.tryLock()) return 0;
    lock.claim(`${deps.pid} ${client || 0}\n`);
    return await loop(event, client, store, session, deps.diagnostics);
  } finally {
    lock.close();
  }
}

function handleSupervisor(deps: LoopDeps, event: PyDict, client: number | null = null): Promise<number> {
  return handleProcess(deps, event, client, "nadzor", deps.supervisorLoop);
}

function handleDebugger(deps: LoopDeps, event: PyDict, client: number | null = null): Promise<number> {
  return handleProcess(deps, event, client, "debug", deps.debuggerLoop);
}

/** Uzbraja proces w tle, jeśli dla sesji jeszcze nie działa; blokada zostaje zwolniona przed uruchomieniem. */
async function armProcess(deps: LoopDeps, kind: DetachedKind, event: PyDict, session: string, store: LoopStore, blocked?: boolean): Promise<void> {
  const prevented = blocked ?? (!deps.settings.supervisorInBackground || deps.supervisorProcess());
  if (prevented) return;
  const client = deps.processes.pidClient();
  const lock = openProcessLock(deps, store, session, kind);
  try {
    if (!(await lockFree(deps, lock, client))) return;
  } finally {
    lock.close();
  }
  deps.diagnostics(`uzbrojenie procesu ${kind}: fork, klient=${pyOptional(client)}`);
  await deps.launcher.launch(kind, event, client);
}

async function armObserver(deps: LoopDeps, event: PyDict, session: string, store: LoopStore): Promise<void> {
  if (!deps.settings.observer) return;
  if (!pyTruthy(event["transcript_path"])) {
    deps.diagnostics("uzbrojenie: brak sciezki transkryptu");
    return;
  }
  const client = deps.processes.pidClient();
  const lock = openProcessLock(deps, store, session, "obserwator");
  try {
    if (!(await lockFree(deps, lock, client))) return;
  } finally {
    lock.close();
  }
  deps.diagnostics(`uzbrojenie: fork, klient=${pyOptional(client)}`);
  await deps.launcher.launch("observer", event, client);
}

/** Błąd systemu przy uruchamianiu procesu nie może zatrzymać hooka. */
async function safely(deps: LoopDeps, failureText: string, action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    deps.diagnostics(`${failureText}: ${reprOsError(failure)}`);
  }
}

function armObserverSafely(deps: LoopDeps, event: PyDict, session: string, store: LoopStore): Promise<void> {
  return safely(deps, "uzbrojenie nie powiodlo sie", () => armObserver(deps, event, session, store));
}

/**
 * Uzbraja proces nadzorcy dla zadanej sesji.
 *
 * @param deps Zależności pętli procesów w tle.
 * @param event Słownik danych zdarzenia.
 * @param session Identyfikator sesji.
 * @param store Magazyn stanu pętli.
 * @returns Obietnica rozwiązywana po uzbrojeniu procesu nadzorcy.
 */
function armSupervisor(deps: LoopDeps, event: PyDict, session: string, store: LoopStore): Promise<void> {
  return armProcess(deps, "nadzor", event, session, store);
}

/**
 * Uzbraja proces nadzorcy, pomijając błędy, aby nie zatrzymać obsługi zdarzenia.
 *
 * @param deps Zależności pętli procesów w tle.
 * @param event Słownik danych zdarzenia.
 * @param session Identyfikator sesji.
 * @param store Magazyn stanu pętli.
 * @returns Obietnica rozwiązywana po próbie uzbrojenia procesu nadzorcy.
 */
function armSupervisorSafely(deps: LoopDeps, event: PyDict, session: string, store: LoopStore): Promise<void> {
  return safely(deps, "uzbrojenie nadzorcy nie powiodlo sie", () => armSupervisor(deps, event, session, store));
}

/**
 * Uzbraja proces debugera, pomijając błędy, aby nie zatrzymać obsługi zdarzenia.
 *
 * @param deps Zależności pętli procesów w tle.
 * @param event Słownik danych zdarzenia.
 * @param session Identyfikator sesji.
 * @param store Magazyn stanu pętli.
 * @returns Obietnica rozwiązywana po próbie uzbrojenia procesu debugera.
 */
function armDebuggerSafely(deps: LoopDeps, event: PyDict, session: string, store: LoopStore): Promise<void> {
  return safely(deps, "uzbrojenie debugera nie powiodlo sie", () => armProcess(deps, "debug", event, session, store));
}

/** Każde zdarzenie agenta głównego przy włączonym nadzorze albo debugerze: proces w tle musi żyć (sesja wznowiona, klient uruchomiony ponownie). */
async function armWhenSupervisionEnabled(deps: LoopDeps, event: PyDict): Promise<void> {
  if (pyTruthy(event["agent_id"]) || deps.supervisorProcess() || !deps.settings.supervisorInBackground) return;
  const session = safeSession(event["session_id"]);
  const store = deps.openStore();
  const state = store.load(session);
  if (pyTruthy((state["nadzor"] as PyDict)["wlaczony"])) await armSupervisorSafely(deps, event, session, store);
  if (pyTruthy((state["debug"] as PyDict)["wlaczony"])) await armDebuggerSafely(deps, event, session, store);
}

export {
  lockFree, handleObserver, handleProcess, handleSupervisor, handleDebugger, armProcess, armObserver, armObserverSafely, armSupervisor, armSupervisorSafely, armDebuggerSafely,
  armWhenSupervisionEnabled, reprOsError, PASSWORD_COMMAND,
};
export type { DetachedKind, LockFile, LoopSystem, ObserverProcesses, TranscriptView, DetachedLauncher, LoopStore, ProcessLoop, LoopDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
