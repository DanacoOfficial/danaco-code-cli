// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hak żądania body→body nakładający znaczniki cache przed wysłaniem.

import type { MessageCreateParams, MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";
import type { MarkableTool } from "./tool-markers.ts";
import type { TranscriptEntry } from "./placement.ts";
import type { TtlContext } from "./ttl-policy.ts";
import { planRequest } from "./planner.ts";
import type { PlannedRequest } from "./planner.ts";

// --- Opcje i wynik ---
/** Opcje haka; wszystkie pola są opcjonalne. */
interface RequestHookOptions {
  querySource?: string;
  ttl?: Partial<TtlContext>;
  scopeRefused?: boolean;
  skipCacheWrite?: boolean;
  estimate?: (text: string) => number;
}

/** Wynik haka: żądanie ze znacznikami i pełny plan. */
interface RequestHookResult {
  params: MessageCreateParams;
  plan: PlannedRequest;
}

/** Części tekstowe systemu w kolejności bloków. */
function systemParts(system: MessageCreateParams["system"]): string[] {
  if (system === undefined) return [];
  if (typeof system === "string") return [system];
  return system.map((block: TextBlockParam) => block.text);
}

/** Wiadomości żądania jako wpisy transkryptu planera. */
function toEntries(messages: readonly MessageParam[]): TranscriptEntry[] {
  return messages.map((message) => ({ type: message.role, message: { content: message.content } }));
}

// --- Hak ---
/**
 * Nakłada plan cache na żądanie: system, ostatnie narzędzie, wiadomości i bety TTL.
 * Pozostałe pola żądania zostają bez zmian.
 */
function applyRequestPlan(
  params: MessageCreateParams,
  keys: CacheKeys,
  options: RequestHookOptions = {},
): RequestHookResult {
  const plan = planRequest(
    {
      systemParts: systemParts(params.system),
      tools: (params.tools ?? []) as MarkableTool[],
      entries: toEntries(params.messages),
      ttl: {
        querySource: options.querySource ?? "sdk",
        subscriber: false,
        usingOverage: false,
        ...options.ttl,
      },
      system: { projectBlocks: new Set<string>(), globalStrategy: false },
      placement: {
        cachingEnabled: true,
        skipCacheWrite: options.skipCacheWrite ?? false,
        canMarkApiSystem: false,
        forkCachePin: false,
        requestLevelMarker: false,
        forkPinStepBack: false,
      },
      tailTerms: {
        proxyDemoted: false,
        experimentalBetasDisabled: false,
        simulateProxyUsage: false,
        skipMessageCacheMarkers: false,
      },
      ...(options.scopeRefused !== undefined ? { scopeRefused: options.scopeRefused } : {}),
      estimate: options.estimate ?? ((text) => Math.ceil(text.length / keys.charsPerToken)),
    },
    keys,
  );
  const betas = [...new Set([...(params.betas ?? []), ...plan.requiredBetas])];
  const next: MessageCreateParams = {
    ...params,
    system: plan.system,
    messages: plan.messages,
    ...(params.tools !== undefined ? { tools: plan.tools as MessageCreateParams["tools"] & object } : {}),
    ...(betas.length > 0 ? { betas } : {}),
  };
  return { params: next, plan };
}

export { applyRequestPlan };
export type { RequestHookOptions, RequestHookResult };
