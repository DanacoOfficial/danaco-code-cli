// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/device (sektor cloud Danaco Code).
// Odpowiedzialność: moduł zawiera tryb pracy w tle na urządzeniu użytkownika, który umożliwia
//   sterowanie Code CLI zdalnie, na przykład z telefonu. Moduł rejestruje urządzenie pod kontem
//   użytkownika w kanałach bramy (/v1/code/channels), publikuje wznawialne sesje lokalne i odpytuje
//   bramę o polecenia. Polecenie uruchomienia tworzy nową sesję albo przejmuje trwającą sesję lokalną,
//   a polecenie zatrzymania kończy sesję. Wiadomości, zatwierdzenia działań i obecność klienta
//   przepływają przez zdarzenia sesji w bramie obsługiwane przez pętlę sesji.
// Zależności: klient bramy, pętla sesji, fabryka procesów sesji oraz moduły node:fs i node:os.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, statSync } from "node:fs";
import { arch, hostname, platform } from "node:os";
import { CloudAuthError } from "./client.ts";
import type { CodeApiClient } from "./client.ts";
import type { ChannelCommand, LocalSessionSummary } from "./contract.ts";
import type { SessionProcessFactory } from "./process.ts";
import { runSessionWorker } from "./session-worker.ts";
import type { SessionWorkerOptions } from "./session-worker.ts";

/** Interfejs opisuje opcje trybu pracy w tle na urządzeniu. */
interface DeviceOptions {
  readonly api: CodeApiClient;
  readonly factory: SessionProcessFactory;
  readonly version: string;
  readonly log: (line: string) => void;
  readonly name: string;
  readonly defaultCwd: string;
  readonly localSessions: () => LocalSessionSummary[];
  readonly signal?: AbortSignal;
  readonly maxSessions?: number;
  readonly pollWaitMs?: number;
  readonly worker?: Pick<SessionWorkerOptions, "pollWaitMs" | "heartbeatMs">;
}

/** Interfejs opisuje działający tryb pracy w tle: kanał urządzenia, sesje w toku i zatrzymanie. */
interface DeviceHandle {
  readonly channelId: string;
  readonly environmentId: string;
  readonly name: string;
  /** Metoda zwraca identyfikatory sesji bramy prowadzonych na urządzeniu. */
  activeSessions(): string[];
  /** Metoda zatrzymuje tryb pracy w tle, kończy sesje i wyrejestrowuje urządzenie. */
  stop(): Promise<void>;
  /** Obietnica rozstrzyga się kodem wyjścia po zakończeniu trybu pracy w tle. */
  readonly done: Promise<number>;
}

/** Stała zawiera możliwości zgłaszane bramie przez urządzenie. */
const DEVICE_CAPABILITIES: readonly string[] = ["start_session", "resume_session", "stop_session", "approvals", "presence"];

/** Stała zawiera domyślną liczbę sesji prowadzonych równolegle na urządzeniu. */
const DEFAULT_MAX_SESSIONS = 4;

/** Funkcja wyznacza nazwę urządzenia: podana nazwa albo nazwa komputera, opcjonalnie z przedrostkiem. */
function deviceName(name: string | undefined, prefix: string | undefined): string {
  if (name !== undefined && name !== "") return name;
  return prefix === undefined || prefix === "" ? hostname() : `${prefix}-${hostname()}`;
}

/** Funkcja czeka podaną liczbę milisekund albo do przerwania. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

/** Funkcja rejestruje urządzenie w bramie i uruchamia pętlę odpytywania, a zwraca uchwyt trybu pracy w tle. */
async function startDeviceChannel(options: DeviceOptions): Promise<DeviceHandle> {
  const { api, log } = options;
  const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const registration = await api.registerChannel(
    {
      name: options.name,
      platform: platform(),
      arch: arch(),
      hostname: hostname(),
      version: options.version,
      capabilities: DEVICE_CAPABILITIES,
      localSessions: options.localSessions(),
    },
    options.signal,
  );
  const channelId = registration.channelId;
  const waitMs = options.pollWaitMs ?? registration.pollWaitMs;
  log(`[remote-control] zarejestrowano urządzenie „${options.name}” jako kanał ${channelId}`);

  const stop = new AbortController();
  options.signal?.addEventListener("abort", () => stop.abort(), { once: true });
  const active = new Map<string, { localSessionId: string | undefined; abort: AbortController; done: Promise<void> }>();

  const startSession = async (command: ChannelCommand): Promise<void> => {
    const cwd = command.cwd ?? options.defaultCwd;
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
      await api.ackChannelCommand(channelId, command.id, "failed", `katalog roboczy nie istnieje: ${cwd}`).catch(() => undefined);
      return;
    }
    const previous = [...active.entries()].find(([, entry]) => command.resumeLocalSessionId !== undefined && entry.localSessionId === command.resumeLocalSessionId);
    if (previous !== undefined) {
      previous[1].abort.abort();
      await previous[1].done;
    } else if (active.size >= maxSessions) {
      await api.ackChannelCommand(channelId, command.id, "refused", "urządzenie prowadzi już największą dozwoloną liczbę sesji").catch(() => undefined);
      return;
    }
    const abort = new AbortController();
    stop.signal.addEventListener("abort", () => abort.abort(), { once: true });
    const child = options.factory(
      {
        sessionId: command.sessionId,
        cwd,
        ...(command.model === undefined ? {} : { model: command.model }),
        ...(command.permissionMode === undefined ? {} : { permissionMode: command.permissionMode }),
        ...(command.resumeLocalSessionId === undefined ? {} : { resumeLocalSessionId: command.resumeLocalSessionId }),
        environmentVariables: {},
      },
      log,
    );
    const done = runSessionWorker({ api, sessionId: command.sessionId, process: child, log, signal: abort.signal, ...options.worker })
      .then((result) => log(`[remote-control] sesja ${command.sessionId} zakończona (${result.reason}, kod ${result.exitCode})`))
      .catch((failure: unknown) => log(`[remote-control] sesja ${command.sessionId} przerwana: ${failure instanceof Error ? failure.message : String(failure)}`))
      .finally(() => void active.delete(command.sessionId));
    active.set(command.sessionId, { localSessionId: command.resumeLocalSessionId, abort, done });
    await api.ackChannelCommand(channelId, command.id, "accepted").catch(() => undefined);
  };

  const handle = async (command: ChannelCommand): Promise<void> => {
    if (command.type === "stop_session") {
      active.get(command.sessionId)?.abort.abort();
      await api.ackChannelCommand(channelId, command.id, "accepted").catch(() => undefined);
      return;
    }
    await startSession(command);
  };

  const loop = (async (): Promise<number> => {
    let published = JSON.stringify(options.localSessions());
    let code = 0;
    while (!stop.signal.aborted && code === 0) {
      const sessions = options.localSessions();
      const serialized = JSON.stringify(sessions);
      try {
        const commands = await api.pollChannel(channelId, maxSessions - active.size, waitMs, serialized === published ? undefined : sessions, stop.signal);
        published = serialized;
        for (const command of commands) await handle(command);
      } catch (failure) {
        if (stop.signal.aborted) break;
        log(`[remote-control] odpytanie bramy nie powiodło się: ${failure instanceof Error ? failure.message : String(failure)}`);
        if (failure instanceof CloudAuthError) code = 1;
        else await pause(1000, stop.signal);
      }
    }
    for (const entry of active.values()) entry.abort.abort();
    await Promise.all([...active.values()].map((entry) => entry.done));
    await api.deregisterChannel(channelId).catch(() => undefined);
    log(`[remote-control] wyrejestrowano urządzenie „${options.name}”`);
    return code;
  })();

  return {
    channelId,
    environmentId: registration.environmentId,
    name: options.name,
    activeSessions: () => [...active.keys()],
    stop: async () => {
      stop.abort();
      await loop;
    },
    done: loop,
  };
}

/** Funkcja uruchamia tryb pracy w tle na urządzeniu i czeka na jego zakończenie; zwraca kod wyjścia. */
async function runDeviceChannel(options: DeviceOptions): Promise<number> {
  const handle = await startDeviceChannel(options);
  return handle.done;
}

export { DEVICE_CAPABILITIES, deviceName, runDeviceChannel, startDeviceChannel };
export type { DeviceHandle, DeviceOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
