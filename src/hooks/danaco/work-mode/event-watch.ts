// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-watch.
//
// Odpowiedzialność: moduł realizuje czuwanie nad agentami pracującymi w tle po zakończeniu tury oraz
// przekazanie prośby agenta podrzędnego do agenta głównego, w tym rozstrzyganie, czy proces klienta
// nadal działa i czy nadzór prowadzi inny proces.
//
// Zależności: biblioteki standardowe node:fs i node:path, typ FileLock, moduł python-format oraz
// moduły work-mode python-io i python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { FileLock } from "../../../shared/file-lock.ts";
import { pythonSplit, pythonStrip } from "../python-format.ts";
import { isOsError } from "./python-io.ts";
import type { PyDict } from "./python-value.ts";
import { pyTruthy } from "./python-value.ts";

/** Kod wyjścia, przy którym klient budzi model treścią ze standardowego wyjścia błędów. */
const WAKEUP_CODE = 2;
/** Zamek w katalogu agentów sesji, który trzyma proces czuwania uruchomiony przez relay sesji aplikacji. */
const RELAY_LOCK_NAME = ".watch-relay.lock";
const PROCESS_ROOT = "/proc";
/** Numer pola czasu startu w pliku `stat` procesu, liczony po nazwie procesu w nawiasach. */
const START_TIME_FIELD = 19;

/** Moduł agentów w tle w zakresie czuwania i zgłoszeń. */
interface WatchAgents {
  sessionDir(session: string): string;
  watch(session: string, alive: () => boolean): string;
  report(text: string): string;
  isAgentError(failure: unknown): boolean;
}

/** Wejście i wyjście procesu hooka. */
interface WatchIo {
  stdout(text: string): void;
  stderr(text: string): void;
  readStdin(): string;
  stdinIsTerminal(): boolean;
}

/** Zależności czuwania: dostęp do agentów w tle, rozpoznanie roli, zamek, wejście i wyjście oraz zegar. */
interface WatchDeps {
  readonly agents: () => WatchAgents | null;
  readonly isSubagent: () => boolean;
  readonly pidClient: () => number | null;
  readonly lock: FileLock;
  readonly diagnostics: (text: string) => void;
  readonly io: WatchIo;
  readonly route: (key: string) => string;
  readonly processRoot?: string;
}

/** Funkcja sprawdzająca, czy proces klienta nadal działa: ten sam numer i ten sam czas startu. */
function clientAlive(client: number | null, root = PROCESS_ROOT): () => boolean {
  const startTime = (): string | null => {
    try {
      const text = readFileSync(join(root, String(client), "stat"), "utf8");
      const fields = pythonSplit(text.slice(text.lastIndexOf(")") + 1));
      return fields[0] === "Z" ? null : (fields[START_TIME_FIELD] ?? null);
    } catch {
      return null;
    }
  };
  if (!client) return () => true;
  const start = startTime();
  return () => start !== null && startTime() === start;
}

/** Czy klient działa w trybie wsadowym bez wejścia strumieniowego; czuwanie wstrzymałoby wtedy koniec tury. */
function isBatchClient(client: number | null, root = PROCESS_ROOT): boolean {
  if (!client) return false;
  let arguments_: string[];
  try {
    arguments_ = new TextDecoder("utf-8").decode(readFileSync(join(root, String(client), "cmdline"))).split("\0");
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    return false;
  }
  const batch = arguments_.some((argument) => argument === "-p" || argument === "--print");
  const stream = arguments_.some((argument, index) => argument === "--input-format=stream-json" || (argument === "--input-format" && index + 1 < arguments_.length && arguments_[index + 1] === "stream-json"));
  return batch && !stream;
}

/**
 * Składa ścieżkę pliku zamka czuwania w katalogu agentów sesji.
 *
 * @param directory Katalog agentów sesji.
 * @returns Ścieżka pliku zamka czuwania.
 */
function relayLockPath(directory: string): string {
  return join(directory, RELAY_LOCK_NAME);
}

/** Czy relay sesji aplikacji czuwa nad tą sesją, czyli zamek jest zajęty przez inny proces. */
function relayIsWatching(lock: FileLock, directory: string): boolean {
  if (!existsSync(relayLockPath(directory))) return false;
  return !lock.tryExclusive(relayLockPath(directory), () => true).ok;
}

/** Czuwanie agentów w tle: czeka na koniec tury albo prośbę podagenta i kończy się kodem 2 z komunikatem. */
function handleWatch(deps: WatchDeps, event: PyDict, client: number | null = null, relay = false): number {
  if (deps.isSubagent() || pyTruthy(event["agent_id"])) return 0;
  const agents = deps.agents();
  const session = pyTruthy(event["session_id"]) ? String(event["session_id"]) : "";
  const watched = client || deps.pidClient();
  const root = deps.processRoot ?? PROCESS_ROOT;
  if (agents === null || !session || isBatchClient(watched, root)) return 0;
  const directory = agents.sessionDir(session);
  const alive = clientAlive(watched, root);
  let message: string;
  if (relay) {
    let isDirectory = false;
    try {
      isDirectory = statSync(directory).isDirectory();
    } catch {
      isDirectory = false;
    }
    if (!isDirectory) return 0;
    const result = deps.lock.tryExclusive(relayLockPath(directory), () => agents.watch(session, alive));
    if (!result.ok) {
      deps.diagnostics(`czuwanie relay: zamek zajety, sesja ${session}`);
      return 0;
    }
    message = result.value;
  } else {
    if (relayIsWatching(deps.lock, directory)) {
      deps.diagnostics(`czuwanie hooka Stop: czuwa relay, sesja ${session}`);
      return 0;
    }
    message = agents.watch(session, alive);
  }
  deps.diagnostics(`czuwanie ${relay ? "relay" : "hooka Stop"}: sesja ${session}, wybudzenie ${message ? "tak" : "nie"}`);
  if (!message) return 0;
  deps.io.stderr(message + "\n");
  return WAKEUP_CODE;
}

/** Zgłoszenie podagenta do agenta głównego (`zglos`): prośba budzi bezczynną sesję agenta głównego. */
function handleReport(deps: WatchDeps, args: readonly string[]): number {
  const agents = deps.agents();
  if (agents === null) {
    deps.io.stderr(deps.route("work_mode.event.report_unavailable") + "\n");
    return 1;
  }
  let text = pythonStrip(args.join(" "));
  if (!text && !deps.io.stdinIsTerminal()) text = pythonStrip(deps.io.readStdin());
  try {
    deps.io.stdout(agents.report(text) + "\n");
  } catch (failure) {
    if (!agents.isAgentError(failure)) throw failure;
    deps.io.stderr((failure as Error).message + "\n");
    return 1;
  }
  return 0;
}

export { WAKEUP_CODE, RELAY_LOCK_NAME, clientAlive, isBatchClient, relayIsWatching, handleWatch, handleReport };
export type { WatchAgents, WatchIo, WatchDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
