// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Degradacja znaczników cache po odmowie 400 dotyczącej `cache_control` albo bety zasięgu, jak w
// pierwowzorze. Stan żyje w sesji; każda zmiana trafia do dziennika jako `cache.degraded`.

import { ApiError } from "../sdk/errors.ts";
import type { ContentBlockParam, MessageCreateParams, MessageParam, Usage } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";
import { apiSystemMarkerUnsupported } from "./coverage.ts";
import { withoutCacheControl } from "./miss-diagnosis.ts";
import { SCOPE_BETA } from "./request-hook.ts";
import { MarkerDegradation, classifyWireError, isBetaRefusal } from "./wire-errors.ts";
import type { DegradationState, WireErrorKind } from "./wire-errors.ts";

type DegradedAction =
  | "retry:prompt-end-mark"
  | "retry:api-system-cache-demote"
  | "retry:beta-rejected:prompt_caching_scope"
  | "retry-succeeded"
  | "end-mark-spent"
  | "api-system-unsupported";

interface DegradedEvent {
  requestId: string | null;
  action: DegradedAction;
  kind?: WireErrorKind;
  state: DegradationState;
}

interface WirePlacement {
  endMarkIndex: number;
  systemMarkedBeforeLast: boolean;
  apiSystemTailMarked: boolean;
  hasSecondMarker: boolean;
}

function hasMarker(content: unknown): boolean {
  return Array.isArray(content) && content.some((block: unknown) => typeof block === "object" && block !== null && (block as { cache_control?: unknown }).cache_control != null);
}

function markedMessages(messages: readonly MessageParam[]): number[] {
  const indices: number[] = [];
  messages.forEach((message, index) => {
    if (hasMarker(message.content)) indices.push(index);
  });
  return indices;
}

/** Znacznik końca promptu stoi na ostatniej oznaczonej wiadomości; rola `system` oznacza api_system. */
function wirePlacement(params: MessageCreateParams): WirePlacement {
  const marked = markedMessages(params.messages);
  const endMarkIndex = marked.at(-1) ?? -1;
  const prefixMarked = hasMarker(params.system) || hasMarker(params.tools) || marked.length > 1;
  return {
    endMarkIndex,
    systemMarkedBeforeLast: endMarkIndex >= 0 && prefixMarked,
    apiSystemTailMarked: marked.some((index) => (params.messages[index]?.role as string) === "system"),
    hasSecondMarker: marked.length > 1,
  };
}

function withoutEndMark(params: MessageCreateParams): MessageCreateParams {
  const index = markedMessages(params.messages).at(-1);
  if (index === undefined) return params;
  const messages = params.messages.map((message, position): MessageParam => {
    if (position !== index || typeof message.content === "string") return message;
    return { ...message, content: message.content.map((block) => withoutCacheControl(block) as ContentBlockParam) };
  });
  return { ...params, messages };
}

/** Znacznik końca promptu znika z każdego żądania, gdy ponowienie trwa albo zostało wyczerpane. */
class CacheRecovery {
  readonly #degradation = new MarkerDegradation();
  readonly #keys: CacheKeys;
  readonly #note: (event: DegradedEvent) => void;

  constructor(keys: CacheKeys, note: (event: DegradedEvent) => void, state?: DegradationState) {
    this.#keys = keys;
    this.#note = note;
    if (state !== undefined) this.#degradation.restore(state);
  }

  get state(): DegradationState {
    return this.#degradation.state();
  }

  canMarkApiSystem(): boolean {
    return this.#degradation.canMarkApiSystem();
  }

  scopeRefused(): boolean {
    return this.#degradation.scopeRefused;
  }

  adjust(params: MessageCreateParams): MessageCreateParams {
    return this.#degradation.endMarkState === "idle" ? params : withoutEndMark(params);
  }

  recover(error: unknown, params: MessageCreateParams, reprepare: () => MessageCreateParams): MessageCreateParams | undefined {
    if (!(error instanceof ApiError) || error.status === null) return undefined;
    if (this.#refusesScope(error.status, error, params)) return reprepare();
    const before = this.#degradation.endMarkState;
    const action = this.#degradation.onError(error.status, error.message, wirePlacement(params));
    const kind = classifyWireError(error.status, error.message);
    if (action === undefined) {
      if (before !== this.#degradation.endMarkState) this.#emit(error.requestId, "end-mark-spent", kind);
      return undefined;
    }
    this.#emit(error.requestId, action, kind);
    return action === "retry:prompt-end-mark" ? withoutEndMark(params) : reprepare();
  }

  retried(requestId: string): void {
    const before = this.#degradation.endMarkState;
    this.#degradation.onRetrySucceeded();
    if (before !== this.#degradation.endMarkState) this.#emit(requestId, "retry-succeeded");
  }

  /** Brak dowodu cache przy znaczniku na ogonie api_system wyłącza ten znacznik w rozmowie. */
  observe(params: MessageCreateParams, usage: Usage, requestId: string): void {
    const placement = wirePlacement(params);
    if (!placement.apiSystemTailMarked || placement.systemMarkedBeforeLast || !this.#degradation.canMarkApiSystem()) return;
    if (!apiSystemMarkerUnsupported(usage, this.#keys)) return;
    this.#degradation.markApiSystemUnsupported();
    this.#emit(requestId, "api-system-unsupported");
  }

  /** Odmowa bety zasięgu daje jedno ponowienie bez `scope` i bez bety (pierwowzór: Lc(Ft, Q1e)). */
  #refusesScope(status: number, error: ApiError, params: MessageCreateParams): boolean {
    if (this.#degradation.scopeRefused || !(params.betas ?? []).includes(SCOPE_BETA) || !isBetaRefusal(status, error.message, SCOPE_BETA)) return false;
    this.#degradation.refuseScope();
    this.#emit(error.requestId, "retry:beta-rejected:prompt_caching_scope");
    return true;
  }

  #emit(requestId: string | null, action: DegradedAction, kind?: WireErrorKind): void {
    this.#note({ requestId, action, ...(kind !== undefined ? { kind } : {}), state: this.#degradation.state() });
  }
}

export { CacheRecovery, markedMessages, wirePlacement, withoutEndMark };
export type { DegradedAction, DegradedEvent, WirePlacement };
