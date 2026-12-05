// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/model.ts
// Responsibility:   Moduł model.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { JsonSchemaObject } from "../../core/index.ts";
import type { Instructions } from "./instructions.ts";
import type { AssistantProfile } from "./profile.ts";

/** To definicja narzędzia sprawdzającego w żądaniu do modelu. */
interface ToolSpec {
  name: string;
  description: string;
  input_schema: JsonSchemaObject;
  /** Skutki uboczne narzędzia; brak oznacza odczyt. */
  side_effects?: string;
}

/** To wywołanie narzędzia zgłoszone przez model. */
interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

interface UserMessage {
  role: "user";
  content: string;
}

interface AssistantMessage {
  role: "assistant";
  content: string;
  tool_calls: ToolCall[];
}

interface ToolMessage {
  role: "tool";
  tool_call_id: string;
  name: string;
  content: string;
  is_error: boolean;
}

type ModelMessage = UserMessage | AssistantMessage | ToolMessage;

/** Żądanie do modelu; pola `model` i `max_tokens` pochodzą wyłącznie z profilu asystenta. */
interface ModelRequest {
  model: string;
  /** To limit tokenów odpowiedzi; obowiązkowy w każdym żądaniu. */
  max_tokens: number;
  system: string;
  skill: string;
  /** To aktualny kontekst sesji głównej po przycięciu do budżetu. */
  main_context: string;
  /** To rozmowa boczna i wymiany narzędziowe bieżącej tury, od najstarszej. */
  messages: ModelMessage[];
  tools: ToolSpec[];
}

interface ModelReply {
  text: string;
  tool_calls: ToolCall[];
  /** Identyfikator modelu podany przez bramę; pusty, gdy brama go nie podaje. */
  model: string;
}

/** To wąski interfejs klienta modelu: odpowiedź strumieniowana fragmentami, wywołania narzędzi w wyniku. */
interface AssistantModel {
  stream(request: ModelRequest, onChunk: (text: string) => void, signal: AbortSignal): Promise<ModelReply>;
}

type FailureKind = "limit" | "model_missing" | "model_mismatch" | "token_limit" | "unavailable" | "format" | "stopped" | "tool_rounds";

type FailureProfile = Pick<AssistantProfile, "model" | "kind">;

/** Komunikat niepowodzenia; brzmienie zależy od rodzaju asystenta i podaje model z jego profilu. */
function failureText(kind: FailureKind, profile: FailureProfile | undefined): string {
  const model = profile === undefined ? "asystenta" : profile.model;
  const guard = profile?.kind === "guard";
  const texts: Record<FailureKind, string> = {
    limit: "Brama modelu odrzuciła żądanie z powodu limitu.",
    model_missing: "Model " + model + " jest niedostępny w bramie.",
    model_mismatch: "Asystent pracuje wyłącznie na modelu " + model + "; inny model odrzucono.",
    token_limit: "Żądanie nie niesie limitu tokenów odpowiedzi z profilu asystenta.",
    unavailable: "Brama modelu nie udzieliła odpowiedzi.",
    format: guard ? "Odpowiedź asystenta nie zawiera poprawnego bloku werdyktu." : "Odpowiedź asystenta nie zawiera propozycji promptu ani pytania.",
    stopped: guard ? "Ocenę zatrzymano przed otrzymaniem odpowiedzi." : "Redakcję zatrzymano przed otrzymaniem odpowiedzi.",
    tool_rounds: "Asystent przekroczył limit rund sprawdzeń i nie przedstawił " + (guard ? "werdyktu." : "propozycji."),
  };
  return texts[kind];
}

class ModelFailure extends Error {
  readonly kind: FailureKind;
  readonly detail: string;

  constructor(kind: FailureKind, detail = "", profile?: FailureProfile) {
    super(failureText(kind, profile) + (detail === "" ? "" : " Szczegóły: " + detail));
    this.name = "ModelFailure";
    this.kind = kind;
    this.detail = detail;
  }
}

const LIMIT_PATTERN = /\b(?:429|529)\b|rate.?limit|overloaded|too many requests|quota|limit/i;
const MISSING_PATTERN = /\b404\b|not_found_error|model.{0,40}(?:not.?found|nie istnieje|unknown|invalid|niedost)|unknown model|invalid model/i;

function classifyFailure(detail: string): FailureKind {
  if (MISSING_PATTERN.test(detail)) return "model_missing";
  if (LIMIT_PATTERN.test(detail)) return "limit";
  return "unavailable";
}

/** Sprowadza dowolny błąd klienta modelu do `ModelFailure`. */
function asFailure(error: unknown, stopped: boolean, profile?: FailureProfile): ModelFailure {
  if (error instanceof ModelFailure) return profile === undefined ? error : new ModelFailure(error.kind, error.detail, profile);
  if (stopped) return new ModelFailure("stopped", "", profile);
  const detail = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim().slice(0, 300);
  return new ModelFailure(classifyFailure(detail), detail, profile);
}

/** Łączy sąsiednie wiadomości Operatora; brama wymaga naprzemiennych ról. */
function alternate(messages: readonly ModelMessage[]): ModelMessage[] {
  const merged: ModelMessage[] = [];
  for (const message of messages) {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.role === "user" && message.role === "user") last.content += "\n\n" + message.content;
    else merged.push({ ...message });
  }
  return merged;
}

interface RequestParts {
  instructions: Instructions;
  mainContext: string;
  messages: readonly ModelMessage[];
  tools: readonly ToolSpec[];
}

/** To jedyne miejsce budowy żądania: model i limit tokenów ze stałych profilu, treści sterujące z plików. */
function buildRequest(profile: AssistantProfile, parts: RequestParts): ModelRequest {
  return { model: profile.model, max_tokens: profile.maxTokens, system: parts.instructions.system, skill: parts.instructions.skill, main_context: parts.mainContext, messages: alternate(parts.messages), tools: [...parts.tools] };
}

/** Odrzuca żądanie z innym modelem albo innym limitem tokenów niż w profilu. */
function requireAssistantModel(profile: AssistantProfile, request: { model: string; max_tokens?: number }): void {
  if (request.model !== profile.model) throw new ModelFailure("model_mismatch", "żądany model: " + request.model, profile);
  if (request.max_tokens !== profile.maxTokens) throw new ModelFailure("token_limit", "limit w żądaniu: " + String(request.max_tokens) + "; profil: " + profile.maxTokens, profile);
}

/** Kontrola żądania po stronie klienta modelu: model należy do jednego z profili i ma jego limit tokenów. */
function requireProfiledRequest(profiles: readonly AssistantProfile[], request: { model: string; max_tokens?: number }): void {
  const profile = profiles.find((item) => item.model === request.model);
  if (profile === undefined) throw new ModelFailure("model_mismatch", "żądany model: " + request.model);
  requireAssistantModel(profile, request);
}

function checkReplyModel(profile: AssistantProfile, reply: ModelReply): void {
  if (reply.model !== "" && !reply.model.startsWith(profile.model)) throw new ModelFailure("model_mismatch", "odpowiedział model: " + reply.model, profile);
}

export { ModelFailure, classifyFailure, asFailure, alternate, buildRequest, requireAssistantModel, requireProfiledRequest, checkReplyModel };
export type { ToolSpec, ToolCall, UserMessage, AssistantMessage, ToolMessage, ModelMessage, ModelRequest, ModelReply, AssistantModel, FailureKind, RequestParts };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
