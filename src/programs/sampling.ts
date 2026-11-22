// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: obsługa żądania próbkowania modelu w połączeniu z programem.
// Odpowiedzialność: moduł obsługuje żądanie serwera o uzupełnienie od modelu (metoda
// `sampling/createMessage`), poddając żądanie zgodzie operatora oraz górnemu limitowi liczby tokenów,
// aby serwer nie sterował modelem bez ograniczeń; wynik uzupełnienia albo odmowa jest zwracana do serwera.
// Zależności: moduł korzysta z funkcji err i ok oraz typu Result modułu shared, z typów protokołu
// połączenia, z typów próbkowania i zgody na żądania serwera oraz z normalizacji bloku treści.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { JsonRpcError, McpClient, ServerRequestHandler } from "./transport-types.ts";
import type { CreateMessageParams, CreateMessageResult, ModelPreferences, SamplingMessage, ServerRequestConsent } from "./mcp-types.ts";
import { normalizeContentBlock } from "./prompts.ts";

const JSON_RPC_INVALID_PARAMS = -32602;
const REQUEST_REJECTED = -32001;
const CONSENT_SUMMARY_LIMIT = 200;

/**
 * Domyślny górny pułap liczby tokenów uzupełnienia, stosowany, gdy integrator nie poda własnego pułapu
 * w zależnościach obsługi.
 */
const SAMPLING_MAX_TOKENS_CAP = 8192;

/** Kanał uzupełnienia modelu; wstrzykiwany przez integratora (wywołanie modelu Code CLI). */
interface SamplingPort {
  complete(params: CreateMessageParams, signal: AbortSignal): Promise<Result<CreateMessageResult, JsonRpcError>>;
}

/** Zależności obsługi sampling: serwer, zgoda operatora, kanał modelu i pułap tokenów. */
interface SamplingDeps {
  serverName: string;
  consent: ServerRequestConsent;
  port: SamplingPort;
  maxTokensCap?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeSamplingMessage(value: unknown): SamplingMessage | undefined {
  if (!isRecord(value)) return undefined;
  const role = value["role"];
  if (role !== "user" && role !== "assistant") return undefined;
  return { role, content: normalizeContentBlock(value["content"]) };
}

function normalizeModelPreferences(value: unknown): ModelPreferences | undefined {
  if (!isRecord(value)) return undefined;
  const prefs: ModelPreferences = {};
  const rawHints = value["hints"];
  if (Array.isArray(rawHints)) prefs.hints = rawHints.filter(isRecord).map((hint) => (typeof hint["name"] === "string" ? { name: hint["name"] } : {}));
  const cost = value["costPriority"];
  if (typeof cost === "number") prefs.costPriority = cost;
  const speed = value["speedPriority"];
  if (typeof speed === "number") prefs.speedPriority = speed;
  const intelligence = value["intelligencePriority"];
  if (typeof intelligence === "number") prefs.intelligencePriority = intelligence;
  return prefs;
}

function normalizeSamplingParams(value: unknown): CreateMessageParams | undefined {
  if (!isRecord(value)) return undefined;
  const rawMessages = value["messages"];
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) return undefined;
  const messages = rawMessages.map(normalizeSamplingMessage).filter((item): item is SamplingMessage => item !== undefined);
  if (messages.length === 0) return undefined;
  const maxTokens = value["maxTokens"];
  if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens) || maxTokens <= 0) return undefined;
  const systemPrompt = typeof value["systemPrompt"] === "string" ? value["systemPrompt"] : undefined;
  const includeContextRaw = value["includeContext"];
  const includeContext = includeContextRaw === "none" || includeContextRaw === "thisServer" || includeContextRaw === "allServers" ? includeContextRaw : undefined;
  const temperature = typeof value["temperature"] === "number" ? value["temperature"] : undefined;
  const rawStop = value["stopSequences"];
  const stopSequences = Array.isArray(rawStop) ? rawStop.filter((item): item is string => typeof item === "string") : undefined;
  const modelPreferences = normalizeModelPreferences(value["modelPreferences"]);
  const metadata = value["metadata"];
  return {
    messages,
    maxTokens,
    ...(systemPrompt !== undefined ? { systemPrompt } : {}),
    ...(includeContext !== undefined ? { includeContext } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(stopSequences !== undefined ? { stopSequences } : {}),
    ...(modelPreferences !== undefined ? { modelPreferences } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

function clampMaxTokens(params: CreateMessageParams, cap: number): CreateMessageParams {
  return params.maxTokens <= cap ? params : { ...params, maxTokens: cap };
}

function summarizeSampling(params: CreateMessageParams): string {
  const first = params.messages.find((message) => message.content.type === "text");
  const snippet = first !== undefined && first.content.type === "text" ? first.content.text : "";
  const base = `${params.messages.length} message(s), maxTokens=${params.maxTokens}`;
  return snippet === "" ? base : `${base}: ${snippet.slice(0, CONSENT_SUMMARY_LIMIT)}`;
}

/**
 * Tworzy procedurę obsługującą żądanie `sampling/createMessage`. Procedura waliduje parametry żądania,
 * ogranicza liczbę tokenów do obowiązującego pułapu, pyta operatora o zgodę, a po jej uzyskaniu zleca
 * uzupełnienie kanałowi modelu; niepoprawne parametry, anulowanie przed zgodą oraz odmowa zgody zwracają
 * odpowiedni błąd.
 *
 * @param deps Zależności obsługi obejmujące nazwę serwera, port zgody, kanał modelu oraz pułap tokenów.
 * @returns Procedura obsługi żądania serwera zwracająca wynik uzupełnienia modelu.
 */
function samplingHandler(deps: SamplingDeps): ServerRequestHandler {
  const cap = deps.maxTokensCap ?? SAMPLING_MAX_TOKENS_CAP;
  return async (params: unknown, signal: AbortSignal): Promise<Result<unknown, JsonRpcError>> => {
    const parsed = normalizeSamplingParams(params);
    if (parsed === undefined) return err({ code: JSON_RPC_INVALID_PARAMS, message: "Invalid sampling/createMessage params." });
    if (signal.aborted) return err({ code: REQUEST_REJECTED, message: "Sampling request aborted before consent." });
    const limited = clampMaxTokens(parsed, cap);
    const approved = await deps.consent.confirm("sampling", deps.serverName, summarizeSampling(limited));
    if (!approved) return err({ code: REQUEST_REJECTED, message: "Sampling request was rejected by the user." });
    return deps.port.complete(limited, signal);
  };
}

/**
 * Rejestruje procedurę obsługi żądania `sampling/createMessage` w kliencie połączenia z programem.
 *
 * @param client Klient połączenia, w którym rejestrowana jest procedura obsługi.
 * @param deps Zależności obsługi próbkowania przekazywane do procedury.
 * @returns Funkcja wyrejestrowująca procedurę obsługi po jej wywołaniu.
 */
function registerSampling(client: McpClient, deps: SamplingDeps): () => void {
  return client.handleServerRequest("sampling/createMessage", samplingHandler(deps));
}

export { samplingHandler, registerSampling, SAMPLING_MAX_TOKENS_CAP };
export type { SamplingPort, SamplingDeps };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
