// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/operator (sektor service Danaco Code).
// Odpowiedzialność: moduł definiuje kontrakt okien Operatora w protokole usługi oraz obsługuje żądania
//   sterujące klienta okienkowego: akcje i przełączniki okien bocznych, załączniki oraz głos, a także
//   buduje wiersze zdarzeń wysyłane do klienta. Żądanie sterujące stanowi atestowany kanał Operatora.
// Zależności: typ `OperatorHost` z modułu hosta Operatora; stała `OPERATOR_TOOLS` i typ `OperatorEvent`
//   z modułu sesji Operatora; typ `Receipt` z rdzenia narzędzi natywnych; typ `InputFrame` z portów
//   mediów; funkcja `actionInput` oraz typy `AttachAction` i `AttachUpload` z kontraktu załączników;
//   stałe `ASSISTANT_IDS` i `PROFILES` z modułu asystentów; typ `ControlResult` z modułu sterowania.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { OperatorHost } from "../operator/host.ts";
import { OPERATOR_TOOLS } from "../operator/session.ts";
import type { OperatorEvent } from "../operator/session.ts";
import type { Receipt } from "../tools/native/core/index.ts";
import type { InputFrame } from "../tools/native/media/ports.ts";
import { actionInput } from "../tools/native/session/attach/contract.ts";
import type { AttachAction, AttachUpload } from "../tools/native/session/attach/contract.ts";
import { ASSISTANT_IDS, PROFILES } from "../tools/native/sub-assist/index.ts";
import type { ControlResult } from "./control.ts";

/** Wywołanie narzędzia Operatora spoza okien asystentów (kolejka, punkty kontrolne, przestrzeń robocza, głos). */
interface OperatorToolRequest {
  subtype: "operator_tool";
  tool: string;
  input: Record<string, unknown>;
}

/** Akcja albo przełącznik okna bocznego: `window` to `subprom`, `subcor` albo `subver`. */
interface OperatorAssistantRequest {
  subtype: "operator_assistant";
  window: string;
  input: Record<string, unknown>;
}

/** Akcja okna rozmowy na załącznikach; treść wklejona w base64, pliki przesyłane wierszami `operator_upload_chunk`. */
interface OperatorAttachRequest {
  subtype: "operator_attach";
  action:
    | { kind: "drop"; paths: string[]; note?: string }
    | { kind: "paste"; name: string; content_base64: string; note?: string }
    | { kind: "upload"; uploads: Array<{ upload: string; name: string; size?: number }>; note?: string }
    | { kind: "remove"; attachment_ids: string[]; plan_id?: string };
}

/** Żądanie dosłania fragmentu przesyłanego pliku; pole `last` oznacza fragment ostatni. */
interface OperatorUploadChunkRequest {
  subtype: "operator_upload_chunk";
  upload: string;
  data_base64: string;
  last?: boolean;
}

/** Żądanie przekazania ramki strumienia głosowego Operatora. */
interface OperatorVoiceFrameRequest {
  subtype: "operator_voice_frame";
  stream: string;
  frame: InputFrame;
}

/** Żądanie pobrania kontraktu okien i przełączników Operatora. */
interface OperatorContractRequest {
  subtype: "operator_contract";
}

/** Suma typów żądań sterujących Operatora obsługiwanych przez moduł. */
type OperatorRequest = OperatorToolRequest | OperatorAssistantRequest | OperatorAttachRequest | OperatorUploadChunkRequest | OperatorVoiceFrameRequest | OperatorContractRequest;

/** Wiersz zdarzenia dla klienta: okno asystenta, załączniki albo głos; wynik wywołania niesie wiersz `tool_delivery`. */
type OperatorEventRow = {
  type: "system";
  subtype: "operator_event";
  channel: OperatorEvent["channel"];
  event: OperatorEvent["event"];
  uuid: string;
  session_id: string;
};

/** Lista podtypów żądań sterujących Operatora obsługiwanych przez moduł. */
const OPERATOR_SUBTYPES: readonly string[] = ["operator_contract", "operator_tool", "operator_assistant", "operator_attach", "operator_upload_chunk", "operator_voice_frame"];

/** Nazwa narzędzia natywnego obsługującego akcje załączników sesji. */
const ATTACH_TOOL = "SessionAttach";

/** Kolejka fragmentów jednego pliku: klient dosyła je żądaniami, narzędzie czyta jako strumień. */
class UploadFeed {
  readonly #chunks: Uint8Array[] = [];
  #closed = false;
  #wake: (() => void) | null = null;

  /**
   * Dopisuje fragment pliku do kolejki i budzi oczekującego czytelnika.
   *
   * @param chunk Fragment danych pliku; fragment pusty jest pomijany.
   * @param last Znacznik ostatniego fragmentu zamykający strumień.
   */
  push(chunk: Uint8Array, last: boolean): void {
    if (chunk.length > 0) this.#chunks.push(chunk);
    if (last) this.#closed = true;
    this.#wake?.();
  }

  /**
   * Udostępnia fragmenty pliku jako strumień asynchroniczny do chwili zamknięcia kolejki.
   *
   * @returns Generator asynchroniczny kolejnych fragmentów pliku.
   */
  async *chunks(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) yield chunk;
      else if (this.#closed) return;
      else await new Promise<void>((resolve) => (this.#wake = resolve));
    }
  }
}

/** Mapa kolejek fragmentów plików indeksowana identyfikatorem przesyłu. */
type Feeds = Map<string, UploadFeed>;

/**
 * Buduje wynik negatywny sterowania z zadanym komunikatem błędu.
 *
 * @param error Komunikat błędu.
 * @returns Wynik sterowania o zachowaniu negatywnym.
 */
function refuse(error: string): ControlResult {
  return { ok: false, error };
}

/**
 * Sprawdza, czy wartość jest rekordem pól o nazwach łańcuchowych.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest obiektem niepustym i nie jest tablicą.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Sprawdza, czy wartość jest tablicą złożoną wyłącznie z łańcuchów znaków.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest tablicą łańcuchów znaków.
 */
function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Buduje wynik pozytywny sterowania zawierający potwierdzenie wykonania narzędzia.
 *
 * @param receipt Potwierdzenie wykonania narzędzia natywnego.
 * @returns Wynik sterowania o zachowaniu pozytywnym.
 */
function receiptResult(receipt: Receipt): ControlResult {
  return { ok: true, response: { receipt } };
}

/** Opis okien i przełączników dla klienta; wartości przełączników odpowiadają parametrom narzędzi. */
function contract(): Record<string, unknown> {
  const guard = { mode: ["watch", "on_demand"], autonomy: ["auto", "consent"], every_min: { minimum: 1, maximum: 1440 } };
  return {
    windows: ASSISTANT_IDS.map((id) => ({ window: id, tool: PROFILES[id].tool, title: PROFILES[id].title, kind: PROFILES[id].kind })),
    switches: { subcor: { ...guard, trigger: ["parallel", "periodic"] }, subver: { ...guard, trigger: ["turn_end", "periodic"] } },
    tools: OPERATOR_TOOLS,
    requests: OPERATOR_SUBTYPES,
    event_row: { type: "system", subtype: "operator_event", channels: ["assistant", "attach", "voice"] },
  };
}

/**
 * Przekształca listę ogłoszonych przesyłów na definicje załączników i rejestruje ich kolejki fragmentów.
 *
 * @param value Wartość oczekiwana jako tablica opisów przesyłów.
 * @param feeds Mapa kolejek fragmentów, do której dopisywane są nowe kolejki.
 * @returns Lista definicji załączników albo wartość niezdefiniowana, gdy dane są niepoprawne.
 */
function uploadsOf(value: unknown, feeds: Feeds): AttachUpload[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const uploads: AttachUpload[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item["upload"] !== "string" || typeof item["name"] !== "string") return undefined;
    const feed = new UploadFeed();
    feeds.set(item["upload"], feed);
    uploads.push({ name: item["name"], chunks: feed.chunks(), ...(typeof item["size"] === "number" ? { size: item["size"] } : {}) });
  }
  return uploads;
}

/**
 * Przekształca treść żądania załączników na akcję załącznika.
 *
 * Obsługiwane są akcje upuszczenia, wklejenia, usunięcia oraz przesłania; akcja o niepoprawnej
 * treści skutkuje wartością niezdefiniowaną.
 *
 * @param raw Treść akcji w postaci rekordu pól.
 * @param feeds Mapa kolejek fragmentów wykorzystywana przy akcji przesłania.
 * @returns Akcja załącznika albo wartość niezdefiniowana dla treści niepoprawnej.
 */
function attachAction(raw: Record<string, unknown>, feeds: Feeds): AttachAction | undefined {
  const note = typeof raw["note"] === "string" ? { note: raw["note"] } : {};
  if (raw["kind"] === "drop" && isStrings(raw["paths"])) return { kind: "drop", paths: raw["paths"], ...note };
  if (raw["kind"] === "paste" && typeof raw["name"] === "string" && typeof raw["content_base64"] === "string") return { kind: "paste", name: raw["name"], bytes: Buffer.from(raw["content_base64"], "base64"), ...note };
  if (raw["kind"] === "remove" && isStrings(raw["attachment_ids"])) return { kind: "remove", attachment_ids: raw["attachment_ids"], ...(typeof raw["plan_id"] === "string" ? { plan_id: raw["plan_id"] } : {}) };
  if (raw["kind"] !== "upload") return undefined;
  const uploads = uploadsOf(raw["uploads"], feeds);
  return uploads === undefined ? undefined : { kind: "upload", uploads, ...note };
}

/**
 * Obsługuje żądanie akcji załączników i uruchamia narzędzie załączników sesji.
 *
 * @param body Treść żądania sterującego.
 * @param host Host Operatora wykonujący narzędzie.
 * @param feeds Mapa kolejek fragmentów plików.
 * @returns Wynik sterowania z potwierdzeniem wykonania albo komunikatem błędu.
 */
function onAttach(body: Record<string, unknown>, host: OperatorHost, feeds: Feeds): ControlResult {
  const action = isRecord(body["action"]) ? attachAction(body["action"], feeds) : undefined;
  if (action === undefined) return refuse("operator_attach: action must be a drop, paste, upload or remove action");
  return receiptResult(host.run(ATTACH_TOOL, actionInput(action, host.session.uploads)));
}

/**
 * Obsługuje żądanie dosłania fragmentu przesyłanego pliku.
 *
 * Fragment jest dopisywany do ogłoszonej wcześniej kolejki; fragment ostatni zamyka i usuwa kolejkę.
 *
 * @param body Treść żądania sterującego.
 * @param feeds Mapa kolejek fragmentów plików.
 * @returns Wynik sterowania pozytywny albo komunikat błędu dla niepoprawnego żądania.
 */
function onChunk(body: Record<string, unknown>, feeds: Feeds): ControlResult {
  const feed = typeof body["upload"] === "string" ? feeds.get(body["upload"]) : undefined;
  if (feed === undefined || typeof body["data_base64"] !== "string") return refuse("operator_upload_chunk: upload must name an announced upload and data_base64 must be a string");
  const last = body["last"] === true;
  feed.push(Buffer.from(body["data_base64"], "base64"), last);
  if (last) feeds.delete(String(body["upload"]));
  return { ok: true };
}

/**
 * Obsługuje żądanie przekazania ramki strumienia głosowego.
 *
 * @param body Treść żądania sterującego.
 * @param host Host Operatora przyjmujący ramkę głosową.
 * @returns Wynik sterowania z informacją o doręczeniu albo komunikatem błędu.
 */
function onVoice(body: Record<string, unknown>, host: OperatorHost): ControlResult {
  if (typeof body["stream"] !== "string" || !isRecord(body["frame"])) return refuse("operator_voice_frame: stream must be a string and frame an object");
  return { ok: true, response: { delivered: host.session.voiceFrame(body["stream"], body["frame"] as InputFrame) } };
}

/**
 * Obsługuje żądanie wywołania narzędzia Operatora albo akcji okna asystenta.
 *
 * @param body Treść żądania sterującego.
 * @param host Host Operatora wykonujący narzędzie.
 * @returns Wynik sterowania z potwierdzeniem wykonania albo komunikatem błędu.
 */
function onCall(body: Record<string, unknown>, host: OperatorHost): ControlResult {
  const input = body["input"] ?? {};
  if (!isRecord(input)) return refuse(String(body["subtype"]) + ": input must be an object");
  if (body["subtype"] === "operator_tool") return typeof body["tool"] === "string" ? receiptResult(host.run(body["tool"], input)) : refuse("operator_tool: tool must be a string");
  return typeof body["window"] === "string" ? receiptResult(host.run(PROFILES[body["window"] as keyof typeof PROFILES]?.tool ?? body["window"], input, body["window"])) : refuse("operator_assistant: window must be a string");
}

/**
 * Tworzy obsługę żądań Operatora dla jednego połączenia klienta.
 *
 * Kolejki fragmentów plików są utrzymywane do doręczenia ostatniego fragmentu. Brak hosta skutkuje
 * wynikiem negatywnym z kodem `unsupported_request`.
 *
 * @param host Opcjonalny host Operatora obsługujący żądania.
 * @returns Funkcja przyjmująca treść żądania i zwracająca wynik sterowania.
 */
function createOperatorRequests(host: OperatorHost | undefined): (body: Record<string, unknown>) => ControlResult {
  const feeds: Feeds = new Map();
  return (body) => {
    const subtype = String(body["subtype"]);
    if (host === undefined) return { ok: false, error: `Unsupported control request subtype: ${subtype}`, code: "unsupported_request" };
    if (subtype === "operator_contract") return { ok: true, response: contract() };
    if (subtype === "operator_attach") return onAttach(body, host, feeds);
    if (subtype === "operator_upload_chunk") return onChunk(body, feeds);
    if (subtype === "operator_voice_frame") return onVoice(body, host);
    return onCall(body, host);
  };
}

/**
 * Rozpoznaje, czy wiersz wejścia pochodzi od Operatora.
 *
 * Wiersz pochodzi od Operatora, gdy nie jest syntetyczny, nie niesie obcego pochodzenia i nie jest
 * związany z użyciem narzędzia nadrzędnego.
 *
 * @param row Wiersz wejścia z polami pochodzenia.
 * @returns Wartość prawda, gdy wiersz pochodzi od Operatora.
 */
function isOperatorRow(row: { isSynthetic?: boolean; origin?: unknown; parent_tool_use_id: string | null }): boolean {
  return row.isSynthetic !== true && row.origin === undefined && row.parent_tool_use_id === null;
}

/**
 * Buduje wiersz zdarzenia Operatora przeznaczony dla klienta.
 *
 * @param event Zdarzenie Operatora wraz z kanałem i treścią.
 * @param uuid Identyfikator wiersza zdarzenia.
 * @param sessionId Identyfikator sesji, do której wiersz należy.
 * @returns Wiersz zdarzenia Operatora.
 */
function operatorEventRow(event: OperatorEvent, uuid: string, sessionId: string): OperatorEventRow {
  return { type: "system", subtype: "operator_event", channel: event.channel, event: event.event, uuid, session_id: sessionId };
}

export { OPERATOR_SUBTYPES, UploadFeed, contract, createOperatorRequests, isOperatorRow, operatorEventRow };
export type { OperatorAssistantRequest, OperatorAttachRequest, OperatorContractRequest, OperatorEventRow, OperatorRequest, OperatorToolRequest, OperatorUploadChunkRequest, OperatorVoiceFrameRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
