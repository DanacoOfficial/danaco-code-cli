// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrakt okien Operatora w protokole usługi: żądania sterujące klienta okienkowego (akcje okien bocznych, przełączniki,
// załączniki, głos) oraz wiersze zdarzeń wysyłane do klienta. Żądanie sterujące jest atestowanym kanałem Operatora.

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

interface OperatorUploadChunkRequest {
  subtype: "operator_upload_chunk";
  upload: string;
  data_base64: string;
  last?: boolean;
}

interface OperatorVoiceFrameRequest {
  subtype: "operator_voice_frame";
  stream: string;
  frame: InputFrame;
}

interface OperatorContractRequest {
  subtype: "operator_contract";
}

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

const OPERATOR_SUBTYPES: readonly string[] = ["operator_contract", "operator_tool", "operator_assistant", "operator_attach", "operator_upload_chunk", "operator_voice_frame"];
const ATTACH_TOOL = "SessionAttach";

/** Kolejka fragmentów jednego pliku: klient dosyła je żądaniami, narzędzie czyta jako strumień. */
class UploadFeed {
  readonly #chunks: Uint8Array[] = [];
  #closed = false;
  #wake: (() => void) | null = null;

  push(chunk: Uint8Array, last: boolean): void {
    if (chunk.length > 0) this.#chunks.push(chunk);
    if (last) this.#closed = true;
    this.#wake?.();
  }

  async *chunks(): AsyncGenerator<Uint8Array> {
    for (;;) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) yield chunk;
      else if (this.#closed) return;
      else await new Promise<void>((resolve) => (this.#wake = resolve));
    }
  }
}

type Feeds = Map<string, UploadFeed>;

function refuse(error: string): ControlResult {
  return { ok: false, error };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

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

function attachAction(raw: Record<string, unknown>, feeds: Feeds): AttachAction | undefined {
  const note = typeof raw["note"] === "string" ? { note: raw["note"] } : {};
  if (raw["kind"] === "drop" && isStrings(raw["paths"])) return { kind: "drop", paths: raw["paths"], ...note };
  if (raw["kind"] === "paste" && typeof raw["name"] === "string" && typeof raw["content_base64"] === "string") return { kind: "paste", name: raw["name"], bytes: Buffer.from(raw["content_base64"], "base64"), ...note };
  if (raw["kind"] === "remove" && isStrings(raw["attachment_ids"])) return { kind: "remove", attachment_ids: raw["attachment_ids"], ...(typeof raw["plan_id"] === "string" ? { plan_id: raw["plan_id"] } : {}) };
  if (raw["kind"] !== "upload") return undefined;
  const uploads = uploadsOf(raw["uploads"], feeds);
  return uploads === undefined ? undefined : { kind: "upload", uploads, ...note };
}

function onAttach(body: Record<string, unknown>, host: OperatorHost, feeds: Feeds): ControlResult {
  const action = isRecord(body["action"]) ? attachAction(body["action"], feeds) : undefined;
  if (action === undefined) return refuse("operator_attach: action must be a drop, paste, upload or remove action");
  return receiptResult(host.run(ATTACH_TOOL, actionInput(action, host.session.uploads)));
}

function onChunk(body: Record<string, unknown>, feeds: Feeds): ControlResult {
  const feed = typeof body["upload"] === "string" ? feeds.get(body["upload"]) : undefined;
  if (feed === undefined || typeof body["data_base64"] !== "string") return refuse("operator_upload_chunk: upload must name an announced upload and data_base64 must be a string");
  const last = body["last"] === true;
  feed.push(Buffer.from(body["data_base64"], "base64"), last);
  if (last) feeds.delete(String(body["upload"]));
  return { ok: true };
}

function onVoice(body: Record<string, unknown>, host: OperatorHost): ControlResult {
  if (typeof body["stream"] !== "string" || !isRecord(body["frame"])) return refuse("operator_voice_frame: stream must be a string and frame an object");
  return { ok: true, response: { delivered: host.session.voiceFrame(body["stream"], body["frame"] as InputFrame) } };
}

function onCall(body: Record<string, unknown>, host: OperatorHost): ControlResult {
  const input = body["input"] ?? {};
  if (!isRecord(input)) return refuse(String(body["subtype"]) + ": input must be an object");
  if (body["subtype"] === "operator_tool") return typeof body["tool"] === "string" ? receiptResult(host.run(body["tool"], input)) : refuse("operator_tool: tool must be a string");
  return typeof body["window"] === "string" ? receiptResult(host.run(PROFILES[body["window"] as keyof typeof PROFILES]?.tool ?? body["window"], input, body["window"])) : refuse("operator_assistant: window must be a string");
}

/** Obsługa żądań Operatora jednego połączenia klienta; strumienie plików żyją do ostatniego fragmentu. */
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

/** Polecenie „/” pochodzi od Operatora, gdy wiersz wejścia nie jest syntetyczny i nie niesie obcego pochodzenia. */
function isOperatorRow(row: { isSynthetic?: boolean; origin?: unknown; parent_tool_use_id: string | null }): boolean {
  return row.isSynthetic !== true && row.origin === undefined && row.parent_tool_use_id === null;
}

function operatorEventRow(event: OperatorEvent, uuid: string, sessionId: string): OperatorEventRow {
  return { type: "system", subtype: "operator_event", channel: event.channel, event: event.event, uuid, session_id: sessionId };
}

export { OPERATOR_SUBTYPES, UploadFeed, contract, createOperatorRequests, isOperatorRow, operatorEventRow };
export type { OperatorAssistantRequest, OperatorAttachRequest, OperatorContractRequest, OperatorEventRow, OperatorRequest, OperatorToolRequest, OperatorUploadChunkRequest, OperatorVoiceFrameRequest };
