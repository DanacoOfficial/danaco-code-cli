// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/client.ts
// Responsibility:   moduł zawiera klienta bramy danaco-code. Klient wysyła każde żądanie z nagłówkiem Authorization typu Bearer niosącym token użytkownika, kieruje je pod adres bazowy interfejsu i zamienia odpowiedzi na typy sektora. Brak adresu interfejsu, brak odpowiedzi bramy na ścieżkę umowy oraz odpowiedź nieobsługiwana przez bramę dają błąd „usługa niedostępna (do dokończenia)” z nazwą brakującego elementu, a odpowiedź 401 daje błąd uwierzytelnienia.
// Dependencies:     moduły cloud/endpoint i cloud/contract, typ źródła zmiennych środowiska, sektor auth (token użytkownika) oraz klucze konfiguracji SDK.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { homedir } from "node:os";
import { resolveUserCredential } from "../auth/user-credential.ts";
import type { DanacoUserCredential } from "../auth/user-credential.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import {
  CODE_PATHS,
  CloudProtocolError,
  parseChannelList,
  parseChannelPoll,
  parseChannelRegistration,
  parseEnvironment,
  parseEnvironmentList,
  parseEventPage,
  parseReleaseResult,
  parseRunnerPoll,
  parseRunnerRegistration,
  parseSession,
  parseSessionList,
  parseSessionRemote,
  parseTeleportSnapshot,
  parseWorkerInputPage,
} from "./contract.ts";
import type {
  ChannelCommand,
  ChannelInfo,
  ChannelRegistration,
  ChannelRegistrationInput,
  CloudEnvironment,
  CloudSession,
  CommandAckStatus,
  CreateSessionInput,
  EnvironmentList,
  EventPage,
  FailureKind,
  LocalSessionSummary,
  PresenceInput,
  ReleaseOutcome,
  ReleaseResult,
  RunnerAssignment,
  RunnerRegistration,
  RunnerRegistrationInput,
  SessionList,
  SessionRemoteConfig,
  TeleportSnapshot,
  WorkerInputPage,
  WorkerStatus,
} from "./contract.ts";
import { CloudUnavailableError, PENDING_ELEMENTS, pendingElementForPath, requireCodeApiBase } from "./endpoint.ts";

/** Typ opisuje funkcję sieciową klienta; test podstawia własną, a domyślna jest funkcją `fetch` środowiska. */
type CloudFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Typ opisuje dostawcę tokenu użytkownika; wartość pusta oznacza brak tokenu. */
type TokenProvider = () => Promise<string | undefined>;

/** Klasa opisuje błąd uwierzytelnienia: brak tokenu użytkownika albo odpowiedź 401 bramy. */
class CloudAuthError extends DanacoError {
  constructor(message: string) {
    super("ERR_CLOUD_AUTH", message);
    this.name = "CloudAuthError";
  }
}

/** Klasa opisuje błąd zgłoszony przez bramę w kopercie błędu z polami `type` i `message`. */
class CloudApiError extends DanacoError {
  readonly status: number;
  readonly type: string;

  constructor(status: number, type: string, message: string) {
    super("ERR_CLOUD_API", `brama danaco-code odpowiedziała błędem ${status} (${type}): ${message}`);
    this.name = "CloudApiError";
    this.status = status;
    this.type = type;
  }
}

/** Interfejs opisuje opcje wywołania jednego żądania do bramy. */
interface RequestOptions {
  readonly body?: unknown;
  readonly query?: Record<string, string | number | undefined>;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number;
}

/** Interfejs opisuje wynik żądania: kod odpowiedzi i ciało odczytane jako JSON albo wartość pusta. */
interface RawResult {
  readonly status: number;
  readonly body: unknown;
}

/** Interfejs opisuje zależności klienta bramy. */
interface CodeApiClientOptions {
  readonly env: EnvSource;
  readonly fetch?: CloudFetch;
  readonly token?: TokenProvider;
  readonly invalidate?: () => void;
  readonly userAgent?: string;
}

/** Stała zawiera domyślny czas oczekiwania na odpowiedź zwykłego żądania w milisekundach. */
const DEFAULT_TIMEOUT_MS = 15000;

/** Stała zawiera zapas czasu dodawany do oczekiwania serwera w żądaniu z długim oczekiwaniem. */
const LONG_POLL_MARGIN_MS = 10000;

/**
 * Funkcja tworzy dostawcę tokenu, który odczytuje poświadczenie konta Danaco (klucz dostępu albo logowanie
 * urządzenia) z sektora uwierzytelniania, oraz funkcję zgłaszającą, że brama odrzuciła bieżący token.
 */
function defaultTokenProvider(env: EnvSource): { token: TokenProvider; invalidate: () => void } {
  let credential: DanacoUserCredential | null | undefined;
  return {
    token: async () => {
      credential ??= await resolveUserCredential(env, { home: env["HOME"] ?? homedir() });
      return credential === null ? undefined : credential.getToken();
    },
    invalidate: () => credential?.invalidate(),
  };
}

/** Funkcja odczytuje kopertę błędu bramy i zwraca typ oraz komunikat albo wartość pustą. */
function errorEnvelope(body: unknown): { type: string; message: string } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const error = (body as Record<string, unknown>)["error"];
  if (typeof error !== "object" || error === null) return undefined;
  const type = (error as Record<string, unknown>)["type"];
  const message = (error as Record<string, unknown>)["message"];
  if (typeof type !== "string") return undefined;
  return { type, message: typeof message === "string" ? message : "" };
}

/** Funkcja odczytuje ciało odpowiedzi jako JSON; ciało puste albo niebędące JSON daje wartość pustą. */
async function readBody(response: Response): Promise<unknown> {
  const raw = await response.text().catch(() => "");
  if (raw === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

/** Klasa opisuje klienta bramy danaco-code używanego przez terminal, usługę, program wykonawczy i urządzenie. */
class CodeApiClient {
  readonly #env: EnvSource;
  readonly #fetch: CloudFetch;
  readonly #token: TokenProvider;
  readonly #invalidate: (() => void) | undefined;
  readonly #userAgent: string;

  constructor(options: CodeApiClientOptions) {
    this.#env = options.env;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    const fallback = options.token === undefined ? defaultTokenProvider(options.env) : undefined;
    this.#token = options.token ?? fallback?.token ?? (async () => undefined);
    this.#invalidate = options.invalidate ?? fallback?.invalidate;
    this.#userAgent = options.userAgent ?? "danaco-code";
  }

  /** Metoda wykonuje żądanie i zwraca kod oraz ciało odpowiedzi po obsłudze błędów wspólnych dla wszystkich ścieżek. */
  async #send(method: string, path: string, options: RequestOptions = {}): Promise<RawResult> {
    const base = requireCodeApiBase(this.#env);
    const element = PENDING_ELEMENTS[pendingElementForPath(path)];
    for (let attempt = 0; ; attempt++) {
      const token = await this.#token();
      if (token === undefined || token === "") {
        throw new CloudAuthError("brak poświadczenia konta Danaco; zaloguj się albo zapisz klucz dostępu poleceniem danaco-code access-key set");
      }
      const url = new URL(base + path);
      for (const [name, value] of Object.entries(options.query ?? {})) if (value !== undefined) url.searchParams.set(name, String(value));
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": this.#userAgent };
      const init: RequestInit = { method, headers };
      if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(options.body);
      }
      const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      init.signal = options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]);
      let response: Response;
      try {
        response = await this.#fetch(url.toString(), init);
      } catch (failure) {
        if (options.signal?.aborted === true) throw failure;
        throw new CloudUnavailableError(element, { cause: failure });
      }
      const body = await readBody(response);
      if (response.status === 401) {
        if (attempt === 0 && this.#invalidate !== undefined) {
          this.#invalidate();
          continue;
        }
        throw new CloudAuthError("brama danaco-code odrzuciła poświadczenie użytkownika (401)");
      }
      const envelope = errorEnvelope(body);
      if (envelope !== undefined && response.status >= 400) throw new CloudApiError(response.status, envelope.type, envelope.message);
      const missing = response.status === 404 || response.status === 405 || response.status === 501 || response.status === 502 || response.status === 503 || response.status === 504;
      if (missing) throw new CloudUnavailableError(element);
      if (response.status >= 400) throw new CloudApiError(response.status, "http_error", `odpowiedź bez koperty błędu (${response.status})`);
      return { status: response.status, body };
    }
  }

  /** Metoda pobiera listę środowisk konta wraz ze środowiskiem domyślnym. */
  async listEnvironments(signal?: AbortSignal): Promise<EnvironmentList> {
    return parseEnvironmentList((await this.#send("GET", CODE_PATHS.environments, { signal })).body);
  }

  /** Metoda pobiera jedno środowisko konta. */
  async getEnvironment(id: string, signal?: AbortSignal): Promise<CloudEnvironment> {
    return parseEnvironment((await this.#send("GET", CODE_PATHS.environment(id), { signal })).body);
  }

  /** Metoda ustawia środowisko domyślne konta i zwraca jego identyfikator. */
  async setDefaultEnvironment(environmentId: string, signal?: AbortSignal): Promise<string> {
    const result = await this.#send("PUT", CODE_PATHS.defaultEnvironment, { body: { environment_id: environmentId }, signal });
    const id = (result.body as Record<string, unknown> | undefined)?.["default_environment_id"];
    return typeof id === "string" ? id : environmentId;
  }

  /** Metoda tworzy sesję w środowisku i zwraca jej opis. */
  async createSession(input: CreateSessionInput, signal?: AbortSignal): Promise<CloudSession> {
    const body: Record<string, unknown> = { environment_id: input.environmentId, client_id: input.clientId };
    if (input.prompt !== undefined) body["prompt"] = input.prompt;
    if (input.title !== undefined) body["title"] = input.title;
    if (input.permissionMode !== undefined) body["permission_mode"] = input.permissionMode;
    if (input.model !== undefined) body["model"] = input.model;
    if (input.cwd !== undefined) body["cwd"] = input.cwd;
    if (input.resumeLocalSessionId !== undefined) body["resume_local_session_id"] = input.resumeLocalSessionId;
    return parseSession((await this.#send("POST", CODE_PATHS.sessions, { body, signal })).body);
  }

  /** Metoda pobiera stronę listy sesji konta. */
  async listSessions(query: { limit?: number; cursor?: string; environmentId?: string } = {}, signal?: AbortSignal): Promise<SessionList> {
    const result = await this.#send("GET", CODE_PATHS.sessions, {
      query: { limit: query.limit, cursor: query.cursor, environment_id: query.environmentId },
      signal,
    });
    return parseSessionList(result.body);
  }

  /** Metoda pobiera opis sesji. */
  async getSession(sessionId: string, signal?: AbortSignal): Promise<CloudSession> {
    return parseSession((await this.#send("GET", CODE_PATHS.session(sessionId), { signal })).body);
  }

  /** Metoda wysyła wiadomość użytkownika do sesji; powtórzenie tego samego identyfikatora wiadomości jest bezskuteczne. */
  async sendMessage(sessionId: string, message: { clientId: string; clientMessageId: string; text: string }, signal?: AbortSignal): Promise<void> {
    const body = { client_id: message.clientId, client_message_id: message.clientMessageId, text: message.text };
    await this.#send("POST", CODE_PATHS.sessionMessages(sessionId), { body, signal });
  }

  /** Metoda przekazuje decyzję użytkownika o zatwierdzeniu działania zgłoszonego żądaniem uprawnienia. */
  async sendApproval(
    sessionId: string,
    approval: { clientId: string; requestId: string; behavior: "allow" | "deny"; message?: string; updatedInput?: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<boolean> {
    const body: Record<string, unknown> = { client_id: approval.clientId, request_id: approval.requestId, behavior: approval.behavior };
    if (approval.message !== undefined) body["message"] = approval.message;
    if (approval.updatedInput !== undefined) body["updated_input"] = approval.updatedInput;
    const result = await this.#send("POST", CODE_PATHS.sessionApprovals(sessionId), { body, signal });
    return (result.body as Record<string, unknown> | undefined)?.["delivered"] !== false;
  }

  /** Metoda żąda przerwania trwającej tury sesji. */
  async interrupt(sessionId: string, clientId: string, signal?: AbortSignal): Promise<void> {
    await this.#send("POST", CODE_PATHS.sessionInterrupt(sessionId), { body: { client_id: clientId }, signal });
  }

  /** Metoda archiwizuje sesję, co kończy jej program wykonawczy. */
  async archiveSession(sessionId: string, signal?: AbortSignal): Promise<void> {
    await this.#send("POST", CODE_PATHS.sessionArchive(sessionId), { body: {}, signal });
  }

  /** Metoda zgłasza obecność klienta przy sesji albo ją wycofuje. */
  async sendPresence(sessionId: string, presence: PresenceInput, signal?: AbortSignal): Promise<void> {
    const body =
      "clear" in presence
        ? { client_id: presence.clientId, clear: true }
        : { client_id: presence.clientId, kind: presence.kind, connected_at: presence.connectedAt };
    await this.#send("POST", CODE_PATHS.sessionPresence(sessionId), { body, signal });
  }

  /** Metoda czeka na zdarzenia sesji o numerach większych niż `after`, nie dłużej niż `waitMs` milisekund. */
  async readEvents(sessionId: string, after: number, waitMs: number, signal?: AbortSignal): Promise<EventPage> {
    const result = await this.#send("GET", CODE_PATHS.sessionEvents(sessionId), {
      query: { after, wait_ms: waitMs },
      signal,
      timeoutMs: waitMs + LONG_POLL_MARGIN_MS,
    });
    return parseEventPage(result.body);
  }

  /** Metoda pobiera migawkę sesji chmurowej potrzebną do przeniesienia jej na urządzenie. */
  async getTeleportSnapshot(sessionId: string, signal?: AbortSignal): Promise<TeleportSnapshot> {
    return parseTeleportSnapshot((await this.#send("GET", CODE_PATHS.sessionTeleport(sessionId), { signal })).body);
  }

  /** Metoda pobiera konfigurację sesji przydzielonej programowi wykonawczemu albo urządzeniu. */
  async getSessionRemote(sessionId: string, signal?: AbortSignal): Promise<SessionRemoteConfig> {
    return parseSessionRemote((await this.#send("GET", CODE_PATHS.sessionRemote(sessionId), { signal })).body);
  }

  /** Metoda dopisuje wiersze wyjścia programu wykonawczego do zdarzeń sesji. */
  async postWorkerEvents(sessionId: string, rows: readonly Record<string, unknown>[], signal?: AbortSignal): Promise<void> {
    await this.#send("POST", CODE_PATHS.workerEvents(sessionId), { body: { events: rows.map((payload) => ({ payload })) }, signal });
  }

  /** Metoda czeka na wiersze wejścia dla programu wykonawczego o numerach większych niż `after`. */
  async readWorkerInput(sessionId: string, after: number, waitMs: number, signal?: AbortSignal): Promise<WorkerInputPage> {
    const result = await this.#send("GET", CODE_PATHS.workerInput(sessionId), {
      query: { after, wait_ms: waitMs },
      signal,
      timeoutMs: waitMs + LONG_POLL_MARGIN_MS,
    });
    return parseWorkerInputPage(result.body);
  }

  /** Metoda zgłasza stan pracy programu wykonawczego sesji. */
  async putWorkerState(sessionId: string, status: WorkerStatus, signal?: AbortSignal): Promise<void> {
    await this.#send("PUT", CODE_PATHS.workerState(sessionId), { body: { worker_status: status }, signal });
  }

  /** Metoda podtrzymuje dzierżawę sesji przez program wykonawczy. */
  async workerHeartbeat(sessionId: string, signal?: AbortSignal): Promise<void> {
    await this.#send("POST", CODE_PATHS.workerHeartbeat(sessionId), { body: {}, signal });
  }

  /** Metoda zgłasza program wykonawczy w bramie. */
  async registerRunner(input: RunnerRegistrationInput, signal?: AbortSignal): Promise<RunnerRegistration> {
    const body: Record<string, unknown> = {
      name: input.name,
      platform: input.platform,
      arch: input.arch,
      version: input.version,
      capabilities: input.capabilities,
      max_sessions: input.maxSessions,
    };
    if (input.environmentId !== undefined) body["environment_id"] = input.environmentId;
    return parseRunnerRegistration((await this.#send("POST", CODE_PATHS.runnersRegister, { body, signal })).body);
  }

  /** Metoda pobiera sesje przydzielone programowi wykonawczemu; brama może przytrzymać odpowiedź do `waitMs` milisekund. */
  async pollRunner(runnerId: string, availableCapacity: number, waitMs: number, signal?: AbortSignal): Promise<RunnerAssignment[]> {
    const result = await this.#send("POST", CODE_PATHS.runnerPoll(runnerId), {
      body: { available_capacity: availableCapacity, wait_ms: waitMs },
      signal,
      timeoutMs: waitMs + LONG_POLL_MARGIN_MS,
    });
    return parseRunnerPoll(result.body);
  }

  /** Metoda zgłasza zwolnienie sesji; odpowiedź może nakazać maszynie powrót do stanu początkowego. */
  async releaseSession(runnerId: string, sessionId: string, outcome: ReleaseOutcome, exitCode: number, signal?: AbortSignal): Promise<ReleaseResult> {
    const result = await this.#send("POST", CODE_PATHS.runnerRelease(runnerId, sessionId), { body: { outcome, exit_code: exitCode }, signal });
    return parseReleaseResult(result.body);
  }

  /** Metoda zgłasza błąd uruchomienia sesji i zwraca informację, czy brama ponowi przydział. */
  async reportFailure(runnerId: string, sessionId: string, reason: string, kind: FailureKind, signal?: AbortSignal): Promise<boolean> {
    const result = await this.#send("POST", CODE_PATHS.runnerReportFailure(runnerId, sessionId), {
      body: { reason: reason.slice(0, 512), failure_kind: kind },
      signal,
    });
    return (result.body as Record<string, unknown> | undefined)?.["retry"] === true;
  }

  /** Metoda wyrejestrowuje program wykonawczy. */
  async deregisterRunner(runnerId: string, reason: string, signal?: AbortSignal): Promise<void> {
    await this.#send("POST", CODE_PATHS.runnerDeregister(runnerId), { body: { reason }, signal });
  }

  /** Metoda pobiera opis puli programów wykonawczych; zwraca ciało odpowiedzi bramy bez zmian. */
  async getRunnerPool(poolId: string, signal?: AbortSignal): Promise<unknown> {
    return (await this.#send("GET", CODE_PATHS.runnerPool(poolId), { signal })).body;
  }

  /** Metoda pobiera programy wykonawcze puli. */
  async listPoolRunners(poolId: string, signal?: AbortSignal): Promise<unknown> {
    return (await this.#send("GET", CODE_PATHS.runnerPoolRunners(poolId), { signal })).body;
  }

  /** Metoda pobiera metadane sekretów puli (nazwy, daty); brama nie zwraca wartości sekretów. */
  async listPoolSecrets(poolId: string, signal?: AbortSignal): Promise<unknown> {
    return (await this.#send("GET", CODE_PATHS.runnerPoolSecrets(poolId), { signal })).body;
  }

  /** Metoda pobiera sesje puli, opcjonalnie z jednym stanem. */
  async listPoolSessions(poolId: string, status: string | undefined, signal?: AbortSignal): Promise<unknown> {
    return (await this.#send("GET", CODE_PATHS.runnerPoolSessions(poolId), { query: { status }, signal })).body;
  }

  /** Metoda zleca ponowny przydział sesji programowi wykonawczemu. */
  async requeueRunnerSession(runnerId: string, sessionId: string, signal?: AbortSignal): Promise<unknown> {
    return (await this.#send("POST", CODE_PATHS.runnerRequeue(runnerId, sessionId), { body: {}, signal })).body;
  }

  /** Metoda wykonuje żądanie do punktów projektów graficznych bramy (`/v1/design/...`) i zwraca ciało odpowiedzi bez zmian. */
  async designRequest(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!path.startsWith("/v1/design/") && path !== "/v1/design") throw new CloudProtocolError(`ścieżka poza /v1/design: ${path}`);
    return (await this.#send(method, path, { ...(body === undefined ? {} : { body }), ...(signal === undefined ? {} : { signal }), timeoutMs: 60000 })).body;
  }

  /** Metoda zgłasza urządzenie użytkownika w kanałach konta; zgłoszenie tej samej nazwy zwraca ten sam kanał. */
  async registerChannel(input: ChannelRegistrationInput, signal?: AbortSignal): Promise<ChannelRegistration> {
    const body = {
      name: input.name,
      kind: "device",
      platform: input.platform,
      arch: input.arch,
      hostname: input.hostname,
      version: input.version,
      capabilities: input.capabilities,
      local_sessions: input.localSessions.map(localSessionWire),
    };
    return parseChannelRegistration((await this.#send("POST", CODE_PATHS.channels, { body, signal })).body);
  }

  /** Metoda pobiera listę kanałów urządzeń konta. */
  async listChannels(signal?: AbortSignal): Promise<ChannelInfo[]> {
    return parseChannelList((await this.#send("GET", CODE_PATHS.channels, { signal })).body);
  }

  /** Metoda pobiera polecenia bramy dla urządzenia; brama może przytrzymać odpowiedź do `waitMs` milisekund. */
  async pollChannel(
    channelId: string,
    availableCapacity: number,
    waitMs: number,
    localSessions: readonly LocalSessionSummary[] | undefined,
    signal?: AbortSignal,
  ): Promise<ChannelCommand[]> {
    const body: Record<string, unknown> = { available_capacity: availableCapacity, wait_ms: waitMs };
    if (localSessions !== undefined) body["local_sessions"] = localSessions.map(localSessionWire);
    const result = await this.#send("POST", CODE_PATHS.channelPoll(channelId), { body, signal, timeoutMs: waitMs + LONG_POLL_MARGIN_MS });
    return parseChannelPoll(result.body);
  }

  /** Metoda potwierdza bramie przyjęcie, odmowę albo niepowodzenie polecenia kanału. */
  async ackChannelCommand(channelId: string, commandId: string, status: CommandAckStatus, reason?: string, signal?: AbortSignal): Promise<void> {
    const body: Record<string, unknown> = { status };
    if (reason !== undefined) body["reason"] = reason;
    await this.#send("POST", CODE_PATHS.channelAck(channelId, commandId), { body, signal });
  }

  /** Metoda wyrejestrowuje urządzenie z kanałów konta. */
  async deregisterChannel(channelId: string, signal?: AbortSignal): Promise<void> {
    await this.#send("DELETE", CODE_PATHS.channel(channelId), { signal });
  }
}

/** Funkcja zamienia streszczenie sesji lokalnej na format bramy. */
function localSessionWire(session: LocalSessionSummary): Record<string, string> {
  return { local_session_id: session.localSessionId, title: session.title, cwd: session.cwd, updated_at: session.updatedAt };
}

export { CloudApiError, CloudAuthError, CodeApiClient, defaultTokenProvider };
export type { CloudFetch, CodeApiClientOptions, TokenProvider };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
