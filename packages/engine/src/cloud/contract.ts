// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/contract.ts
// Responsibility:   moduł opisuje kształt żądań i odpowiedzi ścieżek /v1/code/environments, /v1/code/sessions, /v1/code/runners i /v1/code/channels bramy danaco-code. Moduł zawiera typy używane przez Code CLI, budowniczych ścieżek oraz parsery odpowiedzi, które zamieniają ciała w formacie snake_case na typy w formacie camelCase i zgłaszają błąd protokołu przy niezgodności. Ten sam kształt opisuje dokument umowy bramy danaco-code w katalogu dokumentacji.
// Dependencies:     klasa błędu produktu.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError } from "@danaco-code-cli/shared/index.ts";

/** Typ opisuje rodzaj środowiska: maszynę chmury Danaco albo urządzenie użytkownika. */
type EnvironmentKind = "danaco_cloud" | "device";

/** Typ opisuje rodzaj maszyny Danaco. */
type MachineKind = "linux" | "windows" | "android" | "design_studio";

/** Typ opisuje stan środowiska. */
type EnvironmentState = "available" | "busy" | "unavailable";

/** Typ opisuje stan sesji zgłaszany przez bramę. */
type SessionStatus = "pending" | "running" | "idle" | "requires_action" | "archived" | "failed";

/** Stała zawiera wykaz rodzajów środowisk przyjmowanych od bramy. */
const ENVIRONMENT_KINDS: readonly EnvironmentKind[] = ["danaco_cloud", "device"];

/** Stała zawiera wykaz rodzajów maszyn Danaco przyjmowanych od bramy. */
const MACHINE_KINDS: readonly MachineKind[] = ["linux", "windows", "android", "design_studio"];

/** Stała zawiera wykaz stanów środowiska przyjmowanych od bramy. */
const ENVIRONMENT_STATES: readonly EnvironmentState[] = ["available", "busy", "unavailable"];

/** Stała zawiera wykaz stanów sesji przyjmowanych od bramy. */
const SESSION_STATUSES: readonly SessionStatus[] = ["pending", "running", "idle", "requires_action", "archived", "failed"];

/** Interfejs opisuje środowisko konta: maszynę chmury Danaco albo zarejestrowane urządzenie użytkownika. */
interface CloudEnvironment {
  readonly id: string;
  readonly kind: EnvironmentKind;
  readonly name: string;
  readonly description: string;
  readonly machine: MachineKind | null;
  readonly state: EnvironmentState;
  readonly isDefault: boolean;
}

/** Interfejs opisuje listę środowisk konta wraz z identyfikatorem środowiska domyślnego. */
interface EnvironmentList {
  readonly environments: CloudEnvironment[];
  readonly defaultEnvironmentId: string | undefined;
}

/** Interfejs opisuje sesję prowadzoną przez bramę. */
interface CloudSession {
  readonly id: string;
  readonly environmentId: string;
  readonly environmentKind: EnvironmentKind;
  readonly title: string;
  readonly status: SessionStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastEventSeq: number;
}

/** Interfejs opisuje stronę listy sesji. */
interface SessionList {
  readonly sessions: CloudSession[];
  readonly nextCursor: string | undefined;
}

/** Typ opisuje rodzaj zdarzenia sesji: wyjście programu wykonawczego, wejście klienta albo zmiana stanu. */
type SessionEventKind = "output" | "input" | "state";

/** Interfejs opisuje zdarzenie sesji z numerem w kolejności nadanej przez bramę. */
interface SessionEvent {
  readonly seq: number;
  readonly kind: SessionEventKind;
  readonly payload: Record<string, unknown>;
}

/** Interfejs opisuje stronę zdarzeń sesji i największy numer zdarzenia w sesji. */
interface EventPage {
  readonly events: SessionEvent[];
  readonly lastSeq: number;
}

/** Interfejs opisuje wiersz wejścia, który brama dostarcza programowi wykonawczemu sesji. */
interface WorkerInput {
  readonly seq: number;
  readonly row: Record<string, unknown>;
}

/** Interfejs opisuje stronę wejścia programu wykonawczego. */
interface WorkerInputPage {
  readonly inputs: WorkerInput[];
  readonly lastSeq: number;
}

/** Interfejs opisuje dane tworzące sesję. */
interface CreateSessionInput {
  readonly environmentId: string;
  readonly clientId: string;
  readonly prompt?: string;
  readonly title?: string;
  readonly permissionMode?: string;
  readonly model?: string;
  readonly cwd?: string;
  readonly resumeLocalSessionId?: string;
}

/** Typ opisuje stan pracy programu wykonawczego sesji zgłaszany bramie. */
type WorkerStatus = "running" | "idle" | "requires_action" | "stopped";

/** Interfejs opisuje zgłoszenie obecności klienta przy sesji. */
type PresenceInput =
  | { readonly clientId: string; readonly kind: string; readonly connectedAt: string }
  | { readonly clientId: string; readonly clear: true };

/** Interfejs opisuje zgłoszenie programu wykonawczego w bramie. */
interface RunnerRegistrationInput {
  readonly name: string;
  readonly platform: string;
  readonly arch: string;
  readonly version: string;
  readonly capabilities: readonly string[];
  readonly maxSessions: number;
  readonly environmentId?: string;
}

/** Interfejs opisuje odpowiedź bramy na zgłoszenie programu wykonawczego. */
interface RunnerRegistration {
  readonly runnerId: string;
  readonly environmentId: string;
  readonly pollWaitMs: number;
}

/** Interfejs opisuje sesję przydzieloną programowi wykonawczemu. */
interface RunnerAssignment {
  readonly sessionId: string;
  readonly attempt: number;
}

/** Interfejs opisuje konfigurację sesji, którą program wykonawczy albo urządzenie pobiera przed uruchomieniem. */
interface SessionRemoteConfig {
  readonly sessionId: string;
  readonly environmentId: string;
  readonly permissionMode: string | undefined;
  readonly model: string | undefined;
  readonly cwd: string | undefined;
  readonly resumeLocalSessionId: string | undefined;
  readonly environmentVariables: Record<string, string>;
}

/** Typ opisuje wynik zwolnienia sesji zgłaszany bramie. */
type ReleaseOutcome = "completed" | "stopped" | "failed";

/** Interfejs opisuje odpowiedź bramy na zwolnienie sesji; pole `reset` nakazuje maszynie powrót do stanu początkowego. */
interface ReleaseResult {
  readonly released: boolean;
  readonly reset: boolean;
}

/** Typ opisuje rodzaj błędu uruchomienia sesji zgłaszany bramie. */
type FailureKind = "setup" | "crash" | "timeout";

/** Interfejs opisuje streszczenie sesji lokalnej urządzenia, którą telefon może przejąć. */
interface LocalSessionSummary {
  readonly localSessionId: string;
  readonly title: string;
  readonly cwd: string;
  readonly updatedAt: string;
}

/** Interfejs opisuje zgłoszenie urządzenia użytkownika w kanałach bramy. */
interface ChannelRegistrationInput {
  readonly name: string;
  readonly platform: string;
  readonly arch: string;
  readonly hostname: string;
  readonly version: string;
  readonly capabilities: readonly string[];
  readonly localSessions: readonly LocalSessionSummary[];
}

/** Interfejs opisuje odpowiedź bramy na zgłoszenie urządzenia. */
interface ChannelRegistration {
  readonly channelId: string;
  readonly environmentId: string;
  readonly pollWaitMs: number;
}

/** Interfejs opisuje kanał urządzenia widoczny na liście kanałów konta. */
interface ChannelInfo {
  readonly id: string;
  readonly name: string;
  readonly state: "online" | "offline";
  readonly platform: string;
  readonly lastSeenAt: string;
  readonly environmentId: string;
}

/** Typ opisuje rodzaj polecenia, które brama przekazuje urządzeniu. */
type ChannelCommandType = "start_session" | "stop_session";

/** Interfejs opisuje polecenie bramy dla urządzenia: uruchomienie nowej sesji, przejęcie trwającej albo zatrzymanie. */
interface ChannelCommand {
  readonly id: string;
  readonly type: ChannelCommandType;
  readonly sessionId: string;
  readonly cwd: string | undefined;
  readonly model: string | undefined;
  readonly permissionMode: string | undefined;
  readonly resumeLocalSessionId: string | undefined;
}

/** Typ opisuje odpowiedź urządzenia na polecenie bramy. */
type CommandAckStatus = "accepted" | "refused" | "failed";

/** Interfejs opisuje migawkę sesji chmurowej przenoszonej na urządzenie. */
interface TeleportSnapshot {
  readonly sessionId: string;
  readonly title: string;
  readonly cwd: string | undefined;
  readonly branch: string | undefined;
  readonly model: string | undefined;
  readonly messages: { role: "user" | "assistant"; content: unknown }[];
}

/** Ten obiekt zawiera budowniczych ścieżek bramy względem adresu bazowego. */
const CODE_PATHS = {
  environments: "/v1/code/environments",
  defaultEnvironment: "/v1/code/environments/default",
  environment: (id: string): string => `/v1/code/environments/${encodeURIComponent(id)}`,
  sessions: "/v1/code/sessions",
  session: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}`,
  sessionEvents: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/events`,
  sessionMessages: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/messages`,
  sessionApprovals: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/approvals`,
  sessionInterrupt: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/interrupt`,
  sessionArchive: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/archive`,
  sessionPresence: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/client/presence`,
  sessionRemote: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/remote`,
  sessionTeleport: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/teleport`,
  workerEvents: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/worker/events`,
  workerInput: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/worker/input`,
  workerState: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/worker`,
  workerHeartbeat: (id: string): string => `/v1/code/sessions/${encodeURIComponent(id)}/worker/heartbeat`,
  runnersRegister: "/v1/code/runners/register",
  runnerPoll: (runner: string): string => `/v1/code/runners/${encodeURIComponent(runner)}/poll`,
  runnerRelease: (runner: string, session: string): string =>
    `/v1/code/runners/${encodeURIComponent(runner)}/sessions/${encodeURIComponent(session)}/release`,
  runnerReportFailure: (runner: string, session: string): string =>
    `/v1/code/runners/${encodeURIComponent(runner)}/sessions/${encodeURIComponent(session)}/report-failure`,
  runnerDeregister: (runner: string): string => `/v1/code/runners/${encodeURIComponent(runner)}/deregister`,
  runnerPool: (pool: string): string => `/v1/code/runners/pools/${encodeURIComponent(pool)}`,
  runnerPoolRunners: (pool: string): string => `/v1/code/runners/pools/${encodeURIComponent(pool)}/runners`,
  runnerPoolSecrets: (pool: string): string => `/v1/code/runners/pools/${encodeURIComponent(pool)}/secrets`,
  runnerPoolSessions: (pool: string): string => `/v1/code/runners/pools/${encodeURIComponent(pool)}/sessions`,
  runnerRequeue: (runner: string, session: string): string =>
    `/v1/code/runners/${encodeURIComponent(runner)}/sessions/${encodeURIComponent(session)}/requeue`,
  channels: "/v1/code/channels",
  channel: (id: string): string => `/v1/code/channels/${encodeURIComponent(id)}`,
  channelPoll: (id: string): string => `/v1/code/channels/${encodeURIComponent(id)}/poll`,
  channelAck: (id: string, command: string): string =>
    `/v1/code/channels/${encodeURIComponent(id)}/commands/${encodeURIComponent(command)}/ack`,
} as const;

/** Klasa opisuje błąd protokołu zgłaszany, gdy odpowiedź bramy nie zgadza się z umową. */
class CloudProtocolError extends DanacoError {
  constructor(message: string) {
    super("ERR_CLOUD_PROTOCOL", message);
    this.name = "CloudProtocolError";
  }
}

/** Funkcja sprawdza, że wartość jest obiektem o polach tekstowych indeksowanych nazwą. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Funkcja zwraca pole tekstowe obiektu albo zgłasza błąd protokołu z nazwą pola. */
function text(source: Record<string, unknown>, field: string, where: string): string {
  const value = source[field];
  if (typeof value !== "string" || value === "") throw new CloudProtocolError(`odpowiedź bramy (${where}) nie zawiera pola tekstowego „${field}”`);
  return value;
}

/** Funkcja zwraca pole tekstowe obiektu albo wartość pustą, gdy pole nie jest tekstem. */
function optionalText(source: Record<string, unknown>, field: string): string | undefined {
  const value = source[field];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Funkcja zwraca pole liczbowe obiektu albo wartość zapasową. */
function numberOr(source: Record<string, unknown>, field: string, fallback: number): number {
  const value = source[field];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Funkcja zwraca pole liczby całkowitej obiektu albo zgłasza błąd protokołu z nazwą pola. */
function integer(source: Record<string, unknown>, field: string, where: string): number {
  const value = source[field];
  if (typeof value !== "number" || !Number.isInteger(value)) throw new CloudProtocolError(`odpowiedź bramy (${where}) nie zawiera liczby całkowitej „${field}”`);
  return value;
}

/** Funkcja zwraca tablicę z pola obiektu albo zgłasza błąd protokołu z nazwą pola. */
function list(source: Record<string, unknown>, field: string, where: string): unknown[] {
  const value = source[field];
  if (!Array.isArray(value)) throw new CloudProtocolError(`odpowiedź bramy (${where}) nie zawiera listy „${field}”`);
  return value;
}

/** Funkcja wybiera wartość z wykazu dozwolonych albo zgłasza błąd protokołu. */
function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string, where: string): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  throw new CloudProtocolError(`odpowiedź bramy (${where}) zawiera niedozwoloną wartość pola „${field}”`);
}

/** Funkcja wymaga obiektu JSON w ciele odpowiedzi. */
function object(body: unknown, where: string): Record<string, unknown> {
  if (!isRecord(body)) throw new CloudProtocolError(`odpowiedź bramy (${where}) nie jest obiektem JSON`);
  return body;
}

/** Funkcja zamienia obiekt środowiska z formatu bramy na typ Code CLI. */
function parseEnvironment(value: unknown): CloudEnvironment {
  const source = object(value, "środowisko");
  const machine = source["machine"];
  return {
    id: text(source, "id", "środowisko"),
    kind: oneOf(source["kind"], ENVIRONMENT_KINDS, "kind", "środowisko"),
    name: text(source, "name", "środowisko"),
    description: typeof source["description"] === "string" ? source["description"] : "",
    machine: machine === null || machine === undefined ? null : oneOf(machine, MACHINE_KINDS, "machine", "środowisko"),
    state: oneOf(source["state"] ?? "available", ENVIRONMENT_STATES, "state", "środowisko"),
    isDefault: source["is_default"] === true,
  };
}

/** Funkcja zamienia odpowiedź na listę środowisk na typ Code CLI. */
function parseEnvironmentList(body: unknown): EnvironmentList {
  const source = object(body, "lista środowisk");
  return {
    environments: list(source, "data", "lista środowisk").map(parseEnvironment),
    defaultEnvironmentId: optionalText(source, "default_environment_id"),
  };
}

/** Funkcja zamienia obiekt sesji z formatu bramy na typ Code CLI. */
function parseSession(value: unknown): CloudSession {
  const source = object(value, "sesja");
  return {
    id: text(source, "id", "sesja"),
    environmentId: text(source, "environment_id", "sesja"),
    environmentKind: oneOf(source["environment_kind"], ENVIRONMENT_KINDS, "environment_kind", "sesja"),
    title: typeof source["title"] === "string" ? source["title"] : "",
    status: oneOf(source["status"], SESSION_STATUSES, "status", "sesja"),
    createdAt: text(source, "created_at", "sesja"),
    updatedAt: text(source, "updated_at", "sesja"),
    lastEventSeq: numberOr(source, "last_event_seq", 0),
  };
}

/** Funkcja zamienia odpowiedź na listę sesji na typ Code CLI. */
function parseSessionList(body: unknown): SessionList {
  const source = object(body, "lista sesji");
  return { sessions: list(source, "data", "lista sesji").map(parseSession), nextCursor: optionalText(source, "next_cursor") };
}

/** Funkcja zamienia stronę zdarzeń z formatu bramy na typ Code CLI. */
function parseEventPage(body: unknown): EventPage {
  const source = object(body, "zdarzenia sesji");
  const events = list(source, "data", "zdarzenia sesji").map((item): SessionEvent => {
    const event = object(item, "zdarzenie sesji");
    return {
      seq: integer(event, "seq", "zdarzenie sesji"),
      kind: oneOf(event["kind"], ["output", "input", "state"] as const, "kind", "zdarzenie sesji"),
      payload: object(event["payload"], "zdarzenie sesji"),
    };
  });
  return { events, lastSeq: integer(source, "last_seq", "zdarzenia sesji") };
}

/** Funkcja zamienia stronę wejścia programu wykonawczego z formatu bramy na typ Code CLI. */
function parseWorkerInputPage(body: unknown): WorkerInputPage {
  const source = object(body, "wejście programu wykonawczego");
  const inputs = list(source, "data", "wejście programu wykonawczego").map((item): WorkerInput => {
    const input = object(item, "wejście programu wykonawczego");
    return { seq: integer(input, "seq", "wejście programu wykonawczego"), row: object(input["row"], "wejście programu wykonawczego") };
  });
  return { inputs, lastSeq: integer(source, "last_seq", "wejście programu wykonawczego") };
}

/** Funkcja zamienia odpowiedź na zgłoszenie programu wykonawczego na typ Code CLI. */
function parseRunnerRegistration(body: unknown): RunnerRegistration {
  const source = object(body, "zgłoszenie programu wykonawczego");
  return {
    runnerId: text(source, "runner_id", "zgłoszenie programu wykonawczego"),
    environmentId: text(source, "environment_id", "zgłoszenie programu wykonawczego"),
    pollWaitMs: numberOr(source, "poll_wait_ms", 20000),
  };
}

/** Funkcja zamienia odpowiedź na odpytanie programu wykonawczego na listę przydzielonych sesji. */
function parseRunnerPoll(body: unknown): RunnerAssignment[] {
  const source = object(body, "odpytanie programu wykonawczego");
  return list(source, "assignments", "odpytanie programu wykonawczego").map((item): RunnerAssignment => {
    const assignment = object(item, "przydział sesji");
    return { sessionId: text(assignment, "session_id", "przydział sesji"), attempt: numberOr(assignment, "attempt", 1) };
  });
}

/** Funkcja zamienia konfigurację sesji z formatu bramy na typ Code CLI. */
function parseSessionRemote(body: unknown): SessionRemoteConfig {
  const source = object(body, "konfiguracja sesji");
  const variables = isRecord(source["environment_variables"]) ? source["environment_variables"] : {};
  const environmentVariables: Record<string, string> = {};
  for (const [name, value] of Object.entries(variables)) if (typeof value === "string") environmentVariables[name] = value;
  return {
    sessionId: text(source, "session_id", "konfiguracja sesji"),
    environmentId: text(source, "environment_id", "konfiguracja sesji"),
    permissionMode: optionalText(source, "permission_mode"),
    model: optionalText(source, "model"),
    cwd: optionalText(source, "cwd"),
    resumeLocalSessionId: optionalText(source, "resume_local_session_id"),
    environmentVariables,
  };
}

/** Funkcja zamienia odpowiedź na zwolnienie sesji na typ Code CLI. */
function parseReleaseResult(body: unknown): ReleaseResult {
  const source = object(body, "zwolnienie sesji");
  return { released: source["released"] !== false, reset: source["reset"] === true };
}

/** Funkcja zamienia odpowiedź na zgłoszenie urządzenia na typ Code CLI. */
function parseChannelRegistration(body: unknown): ChannelRegistration {
  const source = object(body, "zgłoszenie urządzenia");
  return {
    channelId: text(source, "channel_id", "zgłoszenie urządzenia"),
    environmentId: text(source, "environment_id", "zgłoszenie urządzenia"),
    pollWaitMs: numberOr(source, "poll_wait_ms", 20000),
  };
}

/** Funkcja zamienia odpowiedź na listę kanałów konta na typ Code CLI. */
function parseChannelList(body: unknown): ChannelInfo[] {
  const source = object(body, "lista kanałów");
  return list(source, "data", "lista kanałów").map((item): ChannelInfo => {
    const channel = object(item, "kanał");
    return {
      id: text(channel, "id", "kanał"),
      name: text(channel, "name", "kanał"),
      state: oneOf(channel["state"], ["online", "offline"] as const, "state", "kanał"),
      platform: typeof channel["platform"] === "string" ? channel["platform"] : "",
      lastSeenAt: typeof channel["last_seen_at"] === "string" ? channel["last_seen_at"] : "",
      environmentId: text(channel, "environment_id", "kanał"),
    };
  });
}

/** Funkcja zamienia odpowiedź na odpytanie kanału na listę poleceń dla urządzenia. */
function parseChannelPoll(body: unknown): ChannelCommand[] {
  const source = object(body, "odpytanie kanału");
  return list(source, "commands", "odpytanie kanału").map((item): ChannelCommand => {
    const command = object(item, "polecenie kanału");
    return {
      id: text(command, "id", "polecenie kanału"),
      type: oneOf(command["type"], ["start_session", "stop_session"] as const, "type", "polecenie kanału"),
      sessionId: text(command, "session_id", "polecenie kanału"),
      cwd: optionalText(command, "cwd"),
      model: optionalText(command, "model"),
      permissionMode: optionalText(command, "permission_mode"),
      resumeLocalSessionId: optionalText(command, "resume_local_session_id"),
    };
  });
}

/** Funkcja zamienia migawkę sesji chmurowej z formatu bramy na typ Code CLI. */
function parseTeleportSnapshot(body: unknown): TeleportSnapshot {
  const source = object(body, "migawka sesji");
  const messages = list(source, "messages", "migawka sesji").map((item) => {
    const message = object(item, "wiadomość migawki");
    return { role: oneOf(message["role"], ["user", "assistant"] as const, "role", "wiadomość migawki"), content: message["content"] };
  });
  return {
    sessionId: text(source, "session_id", "migawka sesji"),
    title: typeof source["title"] === "string" ? source["title"] : "",
    cwd: optionalText(source, "cwd"),
    branch: optionalText(source, "branch"),
    model: optionalText(source, "model"),
    messages,
  };
}

export {
  CODE_PATHS,
  CloudProtocolError,
  ENVIRONMENT_KINDS,
  MACHINE_KINDS,
  SESSION_STATUSES,
  isRecord,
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
};
export type {
  ChannelCommand,
  ChannelCommandType,
  ChannelInfo,
  ChannelRegistration,
  ChannelRegistrationInput,
  CloudEnvironment,
  CloudSession,
  CommandAckStatus,
  CreateSessionInput,
  EnvironmentKind,
  EnvironmentList,
  EnvironmentState,
  EventPage,
  FailureKind,
  LocalSessionSummary,
  MachineKind,
  PresenceInput,
  ReleaseOutcome,
  ReleaseResult,
  RunnerAssignment,
  RunnerRegistration,
  RunnerRegistrationInput,
  SessionEvent,
  SessionEventKind,
  SessionList,
  SessionRemoteConfig,
  SessionStatus,
  TeleportSnapshot,
  WorkerInput,
  WorkerInputPage,
  WorkerStatus,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
