// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sampling MCP: serwer prosi o uzupełnienie od modelu. Żądanie przechodzi przez zgodę operatora i limit
// `maxTokens`, więc serwer nie steruje modelem bez ograniczeń; wynik albo odmowa wraca do serwera.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { JsonRpcError, McpClient, ServerRequestHandler } from "./transport-types.ts";
import type { CreateMessageParams, CreateMessageResult, ModelPreferences, SamplingMessage, ServerRequestConsent } from "./mcp-types.ts";
import { normalizeContentBlock } from "./prompts.ts";

const JSON_RPC_INVALID_PARAMS = -32602;
const REQUEST_REJECTED = -32001;
const CONSENT_SUMMARY_LIMIT = 200;

// Górny pułap `maxTokens` uzupełnienia, gdy integrator nie poda własnego; wartość do przeniesienia do konfiguracji.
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

/** Obsługa `sampling/createMessage`: walidacja, limit tokenów, zgoda operatora, wywołanie modelu. */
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

/** Rejestruje obsługę `sampling/createMessage` w kliencie; zwraca funkcję wypięcia. */
function registerSampling(client: McpClient, deps: SamplingDeps): () => void {
  return client.handleServerRequest("sampling/createMessage", samplingHandler(deps));
}

export { samplingHandler, registerSampling, SAMPLING_MAX_TOKENS_CAP };
export type { SamplingPort, SamplingDeps };
