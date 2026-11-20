// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Degradacja znaczników cache po odmowie 400 dotyczącej znacznika na ogonie api_system albo bety
// zasięgu, jak w pierwowzorze. Stan żyje w sesji; każda zmiana trafia do dziennika jako `cache.degraded`.

import { ApiError } from "../sdk/errors.ts";
import type { MessageCreateParams, MessageParam, Usage } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";
import { apiSystemMarkerUnsupported } from "./coverage.ts";
import { SCOPE_BETA } from "./request-hook.ts";
import { MarkerDegradation, classifyWireError, isBetaRefusal } from "./wire-errors.ts";
import type { DegradationState, WireErrorKind } from "./wire-errors.ts";

type DegradedAction = "retry:api-system-cache-demote" | "retry:beta-rejected:prompt_caching_scope" | "api-system-unsupported";

interface DegradedEvent {
  requestId: string | null;
  action: DegradedAction;
  kind?: WireErrorKind;
  state: DegradationState;
}

/** Pierwowzór `ym`: oznaczona wiadomość roli `system` na drucie. */
interface WirePlacement {
  apiSystemMarked: boolean;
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

/** Warunek `Fh` pierwowzoru dotyczy wyłącznie żądań pobocznych z `isMarkWanted`, których Code CLI nie ma. */
function wirePlacement(params: MessageCreateParams): WirePlacement {
  return { apiSystemMarked: markedMessages(params.messages).some((index) => (params.messages[index]?.role as string) === "system") };
}

/** Wątek główny nie traci znacznika końca promptu: 400 bez znacznika api_system przechodzi jako błąd. */
class CacheRecovery {
  readonly #degradation = new MarkerDegradation();
  readonly #keys: CacheKeys;
  readonly #note: (event: DegradedEvent) => void;

  constructor(keys: CacheKeys, note: (event: DegradedEvent) => void, state?: Partial<DegradationState>) {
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

  recover(error: unknown, params: MessageCreateParams, reprepare: () => MessageCreateParams): MessageCreateParams | undefined {
    if (!(error instanceof ApiError) || error.status === null) return undefined;
    if (this.#refusesScope(error.status, error, params)) return reprepare();
    const action = this.#degradation.onError(error.status, error.message, wirePlacement(params));
    if (action === undefined) return undefined;
    this.#emit(error.requestId, action, classifyWireError(error.status, error.message));
    return reprepare();
  }

  /** Pierwowzór `dIt`: brak dowodu cache przy znaczniku api_system wyłącza ten znacznik w rozmowie. */
  observe(params: MessageCreateParams, usage: Usage, requestId: string): void {
    if (!wirePlacement(params).apiSystemMarked || !this.#degradation.canMarkApiSystem()) return;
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

export { CacheRecovery, markedMessages, wirePlacement };
export type { DegradedAction, DegradedEvent, WirePlacement };
