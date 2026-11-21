// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/relay (sektor cloud Danaco Code).
// Odpowiedzialność: moduł obsługuje tryb usługi dla sesji w środowisku Danaco Environments, czyli
//   proces uruchamiany przez aplikację desktopową z flagą `--cloud` albo `--environment` i protokołem
//   wierszy JSON na standardowym wejściu i wyjściu. Wiersze klienta (wiadomości, odpowiedzi na żądania
//   uprawnień, przerwania) trafiają do sesji w bramie, a zdarzenia wyjścia sesji wracają do klienta bez
//   zmian. Moduł rozumie żądania sterujące `list_environments`, `set_default_environment` i
//   `initialize` z polem `environment`, które wybiera środowisko sesji.
// Zależności: klient bramy, moduł cloud/environments oraz typy umowy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import type { CodeApiClient } from "./client.ts";
import type { CloudEnvironment, CloudSession } from "./contract.ts";
import { isRecord } from "./contract.ts";
import { chooseEnvironment, setDefaultEnvironment } from "./environments.ts";

/** Interfejs opisuje opcje procesu usługi dla sesji w środowisku Danaco Environments. */
interface RelayOptions {
  readonly api: CodeApiClient;
  readonly input: AsyncIterable<string>;
  readonly write: (line: string) => void;
  readonly log: (line: string) => void;
  readonly environmentSelector?: string;
  readonly clientId?: string;
  readonly pollWaitMs?: number;
  readonly drainMs?: number;
  readonly signal?: AbortSignal;
}

/** Stała zawiera podtypy żądań sterujących obsługiwane przez proces usługi dla środowisk. */
const RELAY_SUBTYPES: readonly string[] = ["initialize", "list_environments", "set_default_environment", "interrupt", "end_session"];

/** Stała zawiera domyślny czas oczekiwania na zdarzenia w milisekundach. */
const DEFAULT_POLL_WAIT_MS = 20000;

/** Stała zawiera domyślny czas oczekiwania na wynik trwającej tury po końcu wejścia w milisekundach. */
const DEFAULT_DRAIN_MS = 300000;

/** Funkcja zamienia środowisko na obiekt wysyłany klientowi usługi. */
function environmentWire(environment: CloudEnvironment): Record<string, unknown> {
  return {
    id: environment.id,
    kind: environment.kind,
    name: environment.name,
    description: environment.description,
    machine: environment.machine,
    state: environment.state,
    is_default: environment.isDefault,
  };
}

/** Funkcja wydobywa tekst wiadomości z wiersza wejścia typu `user`. */
function userText(row: Record<string, unknown>): string {
  const message = row["message"];
  if (!isRecord(message)) return "";
  const content = message["content"];
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((block: unknown) => (isRecord(block) && block["type"] === "text" && typeof block["text"] === "string" ? [block["text"]] : [])).join("\n");
}

/**
 * Funkcja prowadzi proces usługi dla sesji w środowisku Danaco Environments i zwraca kod wyjścia. Sesja
 * powstaje przy pierwszym żądaniu `initialize` albo przy pierwszej wiadomości; po końcu wejścia sesja
 * zostaje w chmurze, a proces kończy pracę kodem zero.
 */
async function runCloudRelay(options: RelayOptions): Promise<number> {
  const { api, write, log } = options;
  const clientId = options.clientId ?? randomUUID();
  const stop = new AbortController();
  options.signal?.addEventListener("abort", () => stop.abort(), { once: true });
  const emit = (row: Record<string, unknown>): void => write(JSON.stringify(row));
  const respond = (requestId: string, response?: Record<string, unknown>): void =>
    emit({ type: "control_response", response: { subtype: "success", request_id: requestId, ...(response === undefined ? {} : { response }) } });
  const refuse = (requestId: string, error: string, code: string): void =>
    emit({ type: "control_response", response: { subtype: "error", request_id: requestId, error, error_code: code } });

  let session: CloudSession | undefined;
  let pump: Promise<void> | undefined;
  let ended = false;
  let turnOpen = false;

  const startPump = (created: CloudSession): void => {
    pump = (async (): Promise<void> => {
      let after = 0;
      let failures = 0;
      while (!stop.signal.aborted && !ended) {
        try {
          const page = await api.readEvents(created.id, after, options.pollWaitMs ?? DEFAULT_POLL_WAIT_MS, stop.signal);
          failures = 0;
          for (const event of page.events) {
            after = Math.max(after, event.seq);
            if (event.kind === "output") emit(event.payload);
            if (event.kind === "output" && event.payload["type"] === "result") turnOpen = false;
            if (event.kind === "state" && (event.payload["status"] === "archived" || event.payload["status"] === "failed")) ended = true;
          }
          after = Math.max(after, page.lastSeq);
        } catch (failure) {
          if (stop.signal.aborted) break;
          failures += 1;
          log(`[cloud] odczyt zdarzeń nie powiódł się: ${failure instanceof Error ? failure.message : String(failure)}`);
          if (failures >= 5) ended = true;
          else await new Promise((resolve) => setTimeout(resolve, 500 * failures));
        }
      }
    })();
  };

  const openSession = async (selector: string | undefined, title: string | undefined): Promise<CloudSession> => {
    if (session !== undefined) return session;
    const environment = await chooseEnvironment(api, { write: log }, selector ?? options.environmentSelector, stop.signal);
    const created = await api.createSession({ environmentId: environment.id, clientId, ...(title === undefined ? {} : { title }) }, stop.signal);
    session = created;
    emit({ type: "system", subtype: "init", session_id: created.id, cloud: true, environment: environmentWire(environment) });
    startPump(created);
    return created;
  };

  const control = async (requestId: string, request: Record<string, unknown>): Promise<void> => {
    const subtype = String(request["subtype"]);
    if (subtype === "list_environments") {
      const list = await api.listEnvironments(stop.signal);
      respond(requestId, { environments: list.environments.map(environmentWire), default_environment_id: list.defaultEnvironmentId ?? null });
    } else if (subtype === "set_default_environment") {
      const chosen = await setDefaultEnvironment(api, String(request["environment_id"] ?? ""), stop.signal);
      respond(requestId, { default_environment_id: chosen.id });
    } else if (subtype === "initialize") {
      const environment = typeof request["environment"] === "string" ? request["environment"] : undefined;
      const title = typeof request["title"] === "string" ? request["title"] : undefined;
      const opened = await openSession(environment, title);
      respond(requestId, { session_id: opened.id, environment_id: opened.environmentId });
    } else if (subtype === "interrupt" && session !== undefined) {
      await api.interrupt(session.id, clientId, stop.signal);
      respond(requestId);
    } else if (subtype === "end_session") {
      if (session !== undefined) await api.archiveSession(session.id, stop.signal);
      respond(requestId);
      ended = true;
    } else refuse(requestId, `Unsupported control request subtype: ${subtype}`, "unsupported_request");
  };

  const handleRow = async (row: Record<string, unknown>): Promise<void> => {
    if (row["type"] === "control_request" && typeof row["request_id"] === "string" && isRecord(row["request"])) {
      await control(row["request_id"], row["request"]).catch((failure: unknown) => refuse(String(row["request_id"]), failure instanceof Error ? failure.message : String(failure), "internal_error"));
    } else if (row["type"] === "user") {
      const opened = await openSession(undefined, undefined);
      turnOpen = true;
      await api.sendMessage(opened.id, { clientId, clientMessageId: typeof row["uuid"] === "string" ? row["uuid"] : randomUUID(), text: userText(row) }, stop.signal);
    } else if (row["type"] === "control_response" && isRecord(row["response"]) && session !== undefined) {
      const response = row["response"];
      const answer = isRecord(response["response"]) ? response["response"] : {};
      const requestId = typeof response["request_id"] === "string" ? response["request_id"] : "";
      const allowed = response["subtype"] === "success" && answer["behavior"] === "allow";
      await api.sendApproval(session.id, {
        clientId,
        requestId,
        behavior: allowed ? "allow" : "deny",
        ...(typeof answer["message"] === "string" ? { message: answer["message"] } : {}),
        ...(isRecord(answer["updatedInput"]) ? { updatedInput: answer["updatedInput"] } : {}),
      });
    }
  };

  let code = 0;
  try {
    for await (const line of options.input) {
      const trimmed = line.trim();
      if (trimmed === "") continue;
      let row: unknown;
      try {
        row = JSON.parse(trimmed);
      } catch {
        log("[cloud] pominięto wiersz, który nie jest poprawnym JSON");
        continue;
      }
      if (!isRecord(row)) continue;
      try {
        await handleRow(row);
      } catch (failure) {
        log(`[cloud] ${failure instanceof Error ? failure.message : String(failure)}`);
        code = 1;
      }
      if (ended) break;
    }
    const deadline = Date.now() + (options.drainMs ?? DEFAULT_DRAIN_MS);
    while (turnOpen && !ended && !stop.signal.aborted && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
  } finally {
    ended = true;
    stop.abort();
    await pump;
    if (session !== undefined) await api.sendPresence(session.id, { clientId, clear: true }).catch(() => undefined);
  }
  return code;
}

export { RELAY_SUBTYPES, environmentWire, runCloudRelay, userText };
export type { RelayOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
