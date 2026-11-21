// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/session-worker (sektor cloud Danaco Code).
// Odpowiedzialność: moduł prowadzi jedną sesję po stronie maszyny albo urządzenia. Wiersze wyjścia
//   procesu sesji trafiają do zdarzeń sesji w bramie, a wiersze wejścia bramy (wiadomości,
//   zatwierdzenia, przerwania) trafiają do procesu sesji. Moduł zgłasza stan pracy, podtrzymuje
//   dzierżawę sesji i kończy się, gdy proces sesji zakończy działanie, brama zamknie sesję albo
//   przyjdzie przerwanie.
// Zależności: klient bramy, moduł cloud/process oraz typy umowy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { CloudApiError, CloudAuthError } from "./client.ts";
import type { CodeApiClient } from "./client.ts";
import type { WorkerStatus } from "./contract.ts";
import type { SessionProcess } from "./process.ts";

/** Interfejs opisuje opcje pętli sesji. */
interface SessionWorkerOptions {
  readonly api: CodeApiClient;
  readonly sessionId: string;
  readonly process: SessionProcess;
  readonly log: (line: string) => void;
  readonly signal?: AbortSignal;
  readonly pollWaitMs?: number;
  readonly heartbeatMs?: number;
}

/** Typ opisuje powód zakończenia pętli sesji. */
type WorkerEnd = "exited" | "aborted" | "session_closed" | "gateway_lost";

/** Interfejs opisuje wynik pętli sesji: kod wyjścia procesu i powód zakończenia. */
interface SessionWorkerResult {
  readonly exitCode: number;
  readonly reason: WorkerEnd;
}

/** Stała zawiera domyślny czas oczekiwania na wejście z bramy w milisekundach. */
const DEFAULT_POLL_WAIT_MS = 20000;

/** Stała zawiera domyślny odstęp podtrzymania dzierżawy sesji w milisekundach. */
const DEFAULT_HEARTBEAT_MS = 15000;

/** Stała zawiera liczbę kolejnych niepowodzeń komunikacji z bramą, po której sesja jest zatrzymywana. */
const MAX_CONSECUTIVE_FAILURES = 8;

/** Funkcja ustala stan pracy sesji na podstawie wiersza wyjścia procesu albo zwraca wartość pustą. */
function workerStatusOf(row: Record<string, unknown>): WorkerStatus | undefined {
  if (row["type"] === "result") return "idle";
  const request = row["request"];
  if (row["type"] === "control_request" && typeof request === "object" && request !== null) {
    if ((request as Record<string, unknown>)["subtype"] === "can_use_tool") return "requires_action";
  }
  if (row["type"] === "assistant" || row["type"] === "stream_event") return "running";
  return undefined;
}

/** Funkcja czeka podaną liczbę milisekund albo do przerwania. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

/** Funkcja rozstrzyga, czy błąd oznacza, że brama zamknęła sesję i nie przyjmie dalszej komunikacji. */
function closedByGateway(failure: unknown): boolean {
  return failure instanceof CloudApiError && (failure.status === 404 || failure.status === 409 || failure.status === 410);
}

/**
 * Funkcja prowadzi sesję do końca i zwraca wynik. Funkcja nie zgłasza wyjątków komunikacji, bo
 * niepowodzenia bramy kończą sesję z powodem `gateway_lost`, a odpowiedź 401 kończy ją tak samo.
 */
async function runSessionWorker(options: SessionWorkerOptions): Promise<SessionWorkerResult> {
  const { api, sessionId, process: child, log } = options;
  const pollWaitMs = options.pollWaitMs ?? DEFAULT_POLL_WAIT_MS;
  const stop = new AbortController();
  const outer = options.signal;
  let end: WorkerEnd | undefined;
  const finish = (reason: WorkerEnd): void => {
    end ??= reason;
    stop.abort();
    child.kill();
  };
  if (outer !== undefined) {
    if (outer.aborted) finish("aborted");
    else outer.addEventListener("abort", () => finish("aborted"), { once: true });
  }

  let status: WorkerStatus = "running";
  let failures = 0;
  const noteFailure = (what: string, failure: unknown): void => {
    failures += 1;
    log(`[sesja ${sessionId}] ${what}: ${failure instanceof Error ? failure.message : String(failure)}`);
    if (closedByGateway(failure)) finish("session_closed");
    else if (failure instanceof CloudAuthError || failures >= MAX_CONSECUTIVE_FAILURES) finish("gateway_lost");
  };

  let outbound: Promise<void> = Promise.resolve();
  const send = (row: Record<string, unknown>): void => {
    const next = workerStatusOf(row);
    outbound = outbound.then(async () => {
      try {
        await api.postWorkerEvents(sessionId, [row], stop.signal);
        if (next !== undefined && next !== status) {
          status = next;
          await api.putWorkerState(sessionId, next, stop.signal);
        }
        failures = 0;
      } catch (failure) {
        if (!stop.signal.aborted) noteFailure("nie udało się przekazać wyjścia sesji", failure);
      }
    });
  };
  child.onRow(send);

  const heartbeat = setInterval(() => {
    api.workerHeartbeat(sessionId, stop.signal).catch((failure: unknown) => {
      if (!stop.signal.aborted) noteFailure("nie udało się podtrzymać dzierżawy sesji", failure);
    });
  }, options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS);
  heartbeat.unref();

  const inbound = (async (): Promise<void> => {
    let after = 0;
    while (!stop.signal.aborted) {
      try {
        const page = await api.readWorkerInput(sessionId, after, pollWaitMs, stop.signal);
        failures = 0;
        for (const input of page.inputs) {
          after = Math.max(after, input.seq);
          child.write(input.row);
        }
        after = Math.max(after, page.lastSeq);
      } catch (failure) {
        if (stop.signal.aborted) break;
        noteFailure("nie udało się pobrać wejścia sesji", failure);
        await pause(Math.min(1000, 100 * failures), stop.signal);
      }
    }
  })();

  try {
    await api.putWorkerState(sessionId, "running", stop.signal);
  } catch (failure) {
    noteFailure("nie udało się zgłosić stanu pracy", failure);
  }

  const exitCode = await child.exited;
  end ??= "exited";
  clearInterval(heartbeat);
  await outbound;
  stop.abort();
  await inbound;
  if (end === "exited" || end === "aborted") {
    await api.putWorkerState(sessionId, "stopped").catch(() => undefined);
  }
  return { exitCode, reason: end };
}

export { runSessionWorker, workerStatusOf };
export type { SessionWorkerOptions, SessionWorkerResult, WorkerEnd };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
