// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Planer żądania łączy reguły sektora cache w jedno wejście dla sdk: TTL, podział systemu na
// bloki, znaczniki narzędzi i transkryptu w limicie znaczników żądania, wpisy api_system, audyt
// ogona oraz bety wymagane przez TTL.

import type { CacheControl, MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { resolveMessagesTtl, resolveTtl } from "./ttl-policy.ts";
import type { TtlContext, TtlDecision } from "./ttl-policy.ts";
import { splitSystemBlocks, systemBlocksToParams } from "./system-blocks.ts";
import type { SystemSplitOptions } from "./system-blocks.ts";
import { applyAssistantMarker, applyUserMarker, selectMarkerIndices } from "./placement.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";
import { auditTail } from "./tail-audit.ts";
import type { TailAudit, TailTerms } from "./tail-audit.ts";
import { canMarkTool, markLastTool } from "./tool-markers.ts";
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
  /** Wybór indeksów wiadomości; domyślnie reguły pierwowzoru (`selectMarkerIndices`). */
  selectMarkers?: (input: PlacementInput) => Placement;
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

/** Limit znaczników `cache_control` w jednym żądaniu po stronie API (§3.11). */
const API_MAX_BREAKPOINTS = 4;

/** Liczby znaczników w kolejności pierwszeństwa; znacznik żądania (evict_on_complete) powstaje po planie. */
interface MarkerCounts {
  request: number;
  last: number;
  system: number;
  extra: number;
  tool: number;
}

/**
 * Kolejność pierwszeństwa: znacznik żądania, ostatnia wiadomość, bloki systemu, przypięcie
 * rozwidlenia albo drugi slot, na końcu ostatnie narzędzie, którego prefiks pokrywa znacznik systemu.
 */
function allotMarkers(limit: number, wanted: MarkerCounts): MarkerCounts {
  let left = Math.max(0, limit);
  const take = (count: number): number => {
    const kept = Math.min(count, left);
    left -= kept;
    return kept;
  };
  return { request: take(wanted.request), last: take(wanted.last), system: take(wanted.system), extra: take(wanted.extra), tool: take(wanted.tool) };
}

function keepSystemMarkers(blocks: readonly TextBlockParam[], keep: number): TextBlockParam[] {
  let marked = 0;
  return blocks.map((block) => {
    if (block.cache_control === undefined) return block;
    marked++;
    if (marked <= keep) return block;
    const { cache_control: _, ...rest } = block;
    return rest;
  });
}

function trimPlacement(placement: Placement, kept: MarkerCounts, wanted: MarkerCounts): Placement {
  if (kept.last < wanted.last) return { markerIndices: new Set(), lastMarkerIndex: -1, forkPointPinned: false, parentPromptEndMarked: false };
  if (kept.extra >= wanted.extra) return placement;
  const markerIndices = new Set(placement.lastMarkerIndex >= 0 ? [placement.lastMarkerIndex] : []);
  return { markerIndices, lastMarkerIndex: placement.lastMarkerIndex, forkPointPinned: false, parentPromptEndMarked: false };
}

function wantedMarkers(input: PlanRequestInput, caching: boolean, system: readonly TextBlockParam[], selected: Placement, messageMarks: boolean): MarkerCounts {
  const last = messageMarks && selected.lastMarkerIndex >= 0 ? 1 : 0;
  return {
    request: caching && input.placement.requestLevelMarker ? 1 : 0,
    last,
    system: system.filter((block) => block.cache_control !== undefined).length,
    extra: messageMarks ? selected.markerIndices.size - last : 0,
    tool: caching && input.tools.some(canMarkTool) ? 1 : 0,
  };
}

function transcriptMessages(entries: readonly TranscriptEntry[], placement: Placement, control: CacheControl | undefined, whitespaceUnstampable: boolean): { messages: MessageParam[]; apiSystemIndices: number[] } {
  const messages: MessageParam[] = [];
  const apiSystemIndices: number[] = [];
  entries.forEach((entry, index) => {
    const marked = placement.markerIndices.has(index) ? control : undefined;
    if (entry.type === "user") messages.push({ role: "user", content: applyUserMarker(entry.message.content, marked) });
    else if (entry.type === "assistant") messages.push({ role: "assistant", content: applyAssistantMarker(entry.message.content, marked, whitespaceUnstampable) });
    else apiSystemIndices.push(index);
  });
  return { messages, apiSystemIndices };
}

/**
 * Wpisy api_system są zwracane jako indeksy, ponieważ układa je sdk. Wyłączone cache oznacza brak
 * znaczników i bet. Łączna liczba znaczników nie przekracza limitu API.
 */
function planRequest(input: PlanRequestInput, keys: CacheKeys, oneHourBeta: string = ONE_HOUR_BETA): PlannedRequest {
  const systemTtl = resolveTtl(keys, input.ttl);
  const caching = input.placement.cachingEnabled && systemTtl.reason !== "caching_disabled" && !keys.simulateProxy;
  const messagesTtl = resolveMessagesTtl(keys, systemTtl.ttl, caching && !input.tailTerms.skipMessageCacheMarkers);
  const split = splitSystemBlocks(input.systemParts, { ...input.system, boundaryMarker: keys.boundaryMarker, billingHeaderPrefix: keys.billingHeaderPrefix });
  const scoped = systemBlocksToParams(split.blocks, { caching, ttl: systemTtl.ttl, scopeRefused: input.scopeRefused === true });
  const rewrite = rewriteMidConversation(input.entries, input.midConversationEnabled === true);
  const entries = rewrite?.entries ?? input.entries;
  const select = input.selectMarkers ?? selectMarkerIndices;
  const selected = select({ ...input.placement, entries, cachingEnabled: caching, whitespaceUnstampable: keys.whitespaceUnstampable });
  const control: CacheControl | undefined = caching && messagesTtl !== undefined ? { type: "ephemeral", ttl: messagesTtl } : undefined;
  const wanted = wantedMarkers(input, caching, scoped, selected, control !== undefined);
  const kept = allotMarkers(Math.min(keys.maxBreakpoints, API_MAX_BREAKPOINTS), wanted);
  const system = keepSystemMarkers(scoped, kept.system);
  const placement = trimPlacement(selected, kept, wanted);
  const tools = markLastTool(input.tools, kept.tool > 0 ? { type: "ephemeral", ttl: systemTtl.ttl } : undefined);
  const { messages, apiSystemIndices } = transcriptMessages(entries, placement, control, keys.whitespaceUnstampable);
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
