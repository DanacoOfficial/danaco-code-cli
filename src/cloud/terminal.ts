// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/terminal (sektor cloud Danaco Code).
// Odpowiedzialność: moduł prowadzi z terminala sesję działającą w środowisku Danaco Environments.
//   Moduł tworzy sesję w wybranym środowisku albo dołącza do istniejącej, odbiera strumień zdarzeń z
//   bramy i wypisuje odpowiedzi, wysyła wiadomości użytkownika, przekazuje decyzje o zatwierdzeniu
//   działań i zgłasza obecność klienta. Tryb wydruku wysyła jedną wiadomość i czeka na wynik tury.
//   Wyjście z terminala nie kończy sesji w chmurze, bo sesję można wznowić identyfikatorem.
// Zależności: klient bramy, moduł cloud/environments oraz typy umowy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import type { CodeApiClient } from "./client.ts";
import type { CloudSession, SessionEvent } from "./contract.ts";
import { isRecord } from "./contract.ts";
import type { ChoiceIo } from "./environments.ts";

/** Interfejs opisuje opcje prowadzenia sesji chmurowej z terminala. */
interface CloudTerminalOptions {
  readonly api: CodeApiClient;
  readonly io: ChoiceIo;
  readonly session: CloudSession;
  readonly mode: "interactive" | "print";
  readonly firstMessage?: string;
  readonly clientId?: string;
  readonly signal?: AbortSignal;
  readonly pollWaitMs?: number;
  readonly presenceMs?: number;
}

/** Interfejs opisuje skutek wiersza wyjścia: tekst do wypisania, koniec tury i ewentualne żądanie zatwierdzenia. */
interface RenderedRow {
  readonly text: string;
  readonly turnEnded: boolean;
  readonly succeeded: boolean;
  readonly approval?: { requestId: string; tool: string; summary: string; input: Record<string, unknown> };
}

/** Stała zawiera domyślny czas oczekiwania na zdarzenia w milisekundach. */
const DEFAULT_POLL_WAIT_MS = 20000;

/** Stała zawiera domyślny odstęp zgłoszeń obecności w milisekundach. */
const DEFAULT_PRESENCE_MS = 30000;

/** Funkcja skraca opis wejścia narzędzia do jednego wiersza. */
function summarizeInput(input: unknown): string {
  if (!isRecord(input)) return "";
  const first = Object.values(input).find((value) => typeof value === "string");
  const line = (typeof first === "string" ? first : JSON.stringify(input)).split("\n")[0] ?? "";
  return line.length > 100 ? `${line.slice(0, 100)}…` : line;
}

/** Funkcja zamienia wiersz wyjścia procesu sesji na tekst dla terminala albo zwraca wartość pustą dla wierszy pomijanych. */
function renderRow(row: Record<string, unknown>): RenderedRow | undefined {
  if (row["type"] === "assistant" && isRecord(row["message"])) {
    const content = row["message"]["content"];
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    const parts = blocks.flatMap((block: unknown) => {
      if (!isRecord(block)) return [];
      if (block["type"] === "text" && typeof block["text"] === "string") return [block["text"]];
      if (block["type"] === "tool_use") return [`● ${String(block["name"])}(${summarizeInput(block["input"])})`];
      return [];
    });
    return parts.length === 0 ? undefined : { text: `${parts.join("\n")}\n`, turnEnded: false, succeeded: true };
  }
  if (row["type"] === "result") {
    const subtype = typeof row["subtype"] === "string" ? row["subtype"] : "success";
    return { text: `[${subtype}]\n`, turnEnded: true, succeeded: subtype === "success" };
  }
  const request = row["request"];
  if (row["type"] === "control_request" && isRecord(request) && request["subtype"] === "can_use_tool" && typeof row["request_id"] === "string") {
    const tool = String(request["tool_name"] ?? "narzędzie");
    const input = isRecord(request["input"]) ? request["input"] : {};
    return { text: "", turnEnded: false, succeeded: true, approval: { requestId: row["request_id"], tool, summary: summarizeInput(input), input } };
  }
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

/**
 * Funkcja prowadzi sesję chmurową z terminala i zwraca kod wyjścia. W trybie interaktywnym pętla pyta o
 * kolejne wiadomości do polecenia `/exit`, a w trybie wydruku kończy się po pierwszym wyniku tury: zero
 * po powodzeniu, jeden po błędzie.
 */
async function runCloudTerminal(options: CloudTerminalOptions): Promise<number> {
  const { api, io, session } = options;
  const clientId = options.clientId ?? randomUUID();
  const stop = new AbortController();
  options.signal?.addEventListener("abort", () => stop.abort(), { once: true });
  const connectedAt = new Date().toISOString();
  const pulse = (): void => {
    api.sendPresence(session.id, { clientId, kind: "terminal", connectedAt }, stop.signal).catch(() => undefined);
  };
  pulse();
  const presence = setInterval(pulse, options.presenceMs ?? DEFAULT_PRESENCE_MS);
  presence.unref();

  let turn: { promise: Promise<boolean>; resolve: (ok: boolean) => void } | undefined;
  const beginTurn = (): Promise<boolean> => {
    let resolve: (ok: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((done) => (resolve = done));
    turn = { promise, resolve };
    return promise;
  };
  let closed = false;

  const handleEvent = async (event: SessionEvent): Promise<void> => {
    if (event.kind === "state") {
      const status = event.payload["status"];
      if (status === "archived" || status === "failed") {
        closed = true;
        io.write(`[sesja ${String(status)}]\n`);
        turn?.resolve(false);
      }
      return;
    }
    if (event.kind === "input") {
      if (event.payload["client_id"] !== clientId) {
        const message = isRecord(event.payload["message"]) ? event.payload["message"]["content"] : undefined;
        if (typeof message === "string") io.write(`[inny klient] > ${message}\n`);
      }
      return;
    }
    const rendered = renderRow(event.payload);
    if (rendered === undefined) return;
    if (rendered.text !== "") io.write(rendered.text);
    if (rendered.approval !== undefined) {
      const approval = rendered.approval;
      const answer = io.ask === undefined ? "n" : await io.ask(`Zezwolić na ${approval.tool}(${approval.summary})? [y/N] `);
      const allowed = answer.trim().toLowerCase().startsWith("y");
      await api
        .sendApproval(session.id, {
          clientId,
          requestId: approval.requestId,
          behavior: allowed ? "allow" : "deny",
          ...(allowed ? { updatedInput: approval.input } : { message: io.ask === undefined ? "Brak operatora, który mógłby zatwierdzić działanie." : "Operator odmówił." }),
        })
        .catch(() => undefined);
    }
    if (rendered.turnEnded) turn?.resolve(rendered.succeeded);
  };

  const pump = (async (): Promise<void> => {
    let after = 0;
    let failures = 0;
    while (!stop.signal.aborted && !closed) {
      try {
        const page = await api.readEvents(session.id, after, options.pollWaitMs ?? DEFAULT_POLL_WAIT_MS, stop.signal);
        failures = 0;
        for (const event of page.events) {
          after = Math.max(after, event.seq);
          await handleEvent(event);
        }
        after = Math.max(after, page.lastSeq);
      } catch (failure) {
        if (stop.signal.aborted) break;
        failures += 1;
        if (failures >= 5) {
          io.write(`[utracono połączenie z bramą: ${failure instanceof Error ? failure.message : String(failure)}]\n`);
          closed = true;
          turn?.resolve(false);
          break;
        }
        await pause(500 * failures, stop.signal);
      }
    }
  })();

  const send = async (text: string): Promise<boolean> => {
    const waiting = beginTurn();
    await api.sendMessage(session.id, { clientId, clientMessageId: randomUUID(), text }, stop.signal);
    return waiting;
  };

  let code = 0;
  try {
    if (options.mode === "print") {
      code = options.firstMessage !== undefined && options.firstMessage !== "" && (await send(options.firstMessage)) ? 0 : 1;
    } else {
      if (options.firstMessage !== undefined && options.firstMessage !== "") await send(options.firstMessage);
      while (!closed && io.ask !== undefined) {
        const line = (await io.ask("\n> ")).trim();
        if (line === "/exit" || line === "/quit") break;
        if (line === "") continue;
        if (line === "/interrupt") await api.interrupt(session.id, clientId);
        else await send(line);
      }
    }
  } finally {
    clearInterval(presence);
    stop.abort();
    await pump;
    await api.sendPresence(session.id, { clientId, clear: true }).catch(() => undefined);
  }
  return code;
}

export { renderRow, runCloudTerminal };
export type { CloudTerminalOptions, RenderedRow };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
