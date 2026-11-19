// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Planer żądania łączy reguły sektora cache w jedno wejście dla sdk: TTL, podział systemu na
// bloki, znaczniki narzędzi i transkryptu, wpisy api_system, audyt ogona oraz bety wymagane przez
// TTL.

import type { MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { resolveMessagesTtl, resolveTtl } from "./ttl-policy.ts";
import type { TtlContext, TtlDecision } from "./ttl-policy.ts";
import { splitSystemBlocks, systemBlocksToParams } from "./system-blocks.ts";
import type { SystemSplitOptions } from "./system-blocks.ts";
import { applyAssistantMarker, applyUserMarker, selectMarkerIndices } from "./placement.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";
import { auditTail } from "./tail-audit.ts";
import type { TailAudit, TailTerms } from "./tail-audit.ts";
import { markLastTool } from "./tool-markers.ts";
import type { MarkableTool } from "./tool-markers.ts";
import { rewriteMidConversation } from "./midconv.ts";
import type { MidConversationRewrite } from "./midconv.ts";

interface PlanRequestInput {
  systemParts: readonly (string | undefined)[];
  tools: readonly MarkableTool[];
  entries: readonly TranscriptEntry[];
  ttl: TtlContext;
  system: Omit<SystemSplitOptions, "boundaryMarker" | "billingHeaderPrefix">;
  placement: Omit<PlacementInput, "entries" | "whitespaceUnstampable">;
  tailTerms: TailTerms;
  scopeRefused?: boolean;
  midConversationEnabled?: boolean;
  estimate: (text: string) => number;
}

interface PlannedRequest {
  system: TextBlockParam[];
  messages: MessageParam[];
  tools: MarkableTool[];
  systemTtl: TtlDecision;
  messagesTtl: Ttl | undefined;
  placement: Placement;
  rewrite: MidConversationRewrite | undefined;
  apiSystemIndices: number[];
  tail: TailAudit;
  requiredBetas: string[];
}

/** Nazwa bety wymaganej dla godzinnego TTL; wartość z pierwowzoru można nadpisać parametrem. */
const ONE_HOUR_BETA = "extended-cache-ttl-2025-04-11";

/**
 * Wpisy api_system są zwracane jako indeksy, ponieważ układa je sdk. Wyłączone cache oznacza brak
 * znaczników i bet.
 */
function planRequest(input: PlanRequestInput, keys: CacheKeys, oneHourBeta: string = ONE_HOUR_BETA): PlannedRequest {
  const systemTtl = resolveTtl(keys, input.ttl);
  const caching = input.placement.cachingEnabled && systemTtl.reason !== "caching_disabled" && !keys.simulateProxy;
  const messagesTtl = resolveMessagesTtl(keys, systemTtl.ttl, caching && !input.tailTerms.skipMessageCacheMarkers);
  const split = splitSystemBlocks(input.systemParts, { ...input.system, boundaryMarker: keys.boundaryMarker, billingHeaderPrefix: keys.billingHeaderPrefix });
  const system = systemBlocksToParams(split.blocks, { caching, ttl: systemTtl.ttl, ...(input.scopeRefused !== undefined ? { scopeRefused: input.scopeRefused } : {}) });
  const tools = markLastTool(input.tools, caching ? { type: "ephemeral", ttl: systemTtl.ttl } : undefined);
  const rewrite = rewriteMidConversation(input.entries, input.midConversationEnabled === true);
  const entries = rewrite?.entries ?? input.entries;
  const placement = selectMarkerIndices({ ...input.placement, entries, cachingEnabled: caching, whitespaceUnstampable: keys.whitespaceUnstampable });
  const control = caching && messagesTtl !== undefined ? ({ type: "ephemeral", ttl: messagesTtl } as const) : undefined;
  const messages: MessageParam[] = [];
  const apiSystemIndices: number[] = [];
  entries.forEach((entry, index) => {
    const marked = placement.markerIndices.has(index) ? control : undefined;
    if (entry.type === "user") messages.push({ role: "user", content: applyUserMarker(entry.message.content, marked) });
    else if (entry.type === "assistant") messages.push({ role: "assistant", content: applyAssistantMarker(entry.message.content, marked, keys.whitespaceUnstampable) });
    else apiSystemIndices.push(index);
  });
  const tail = auditTail({
    entries,
    firstTailIndex: caching && placement.lastMarkerIndex >= 0 ? placement.lastMarkerIndex + 1 : 0,
    cachingOn: caching,
    skipCacheWrite: input.placement.skipCacheWrite,
    canMarkApiSystem: input.placement.canMarkApiSystem,
    terms: input.tailTerms,
    whitespaceUnstampable: keys.whitespaceUnstampable,
    oversizedTokens: keys.tailOversizedTokens,
    estimate: input.estimate,
  });
  const requiredBetas = caching && (systemTtl.ttl === "1h" || messagesTtl === "1h") ? [oneHourBeta] : [];
  return { system, messages, tools, systemTtl, messagesTtl, placement, rewrite, apiSystemIndices, tail, requiredBetas };
}

export { ONE_HOUR_BETA, planRequest };
export type { PlanRequestInput, PlannedRequest };
