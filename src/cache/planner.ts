// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Planer żądania łączy reguły sektora cache w jedno wejście dla sdk: TTL, podział systemu na
// bloki, znaczniki transkryptu w limicie znaczników żądania oraz bety wymagane przez TTL.
// Definicje narzędzi nie dostają znacznika, jak w żądaniu głównym pierwowzoru.

import type { CacheControl, MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { resolveMessagesTtl, resolveTtl } from "./ttl-policy.ts";
import type { TtlContext, TtlDecision } from "./ttl-policy.ts";
import { splitSystemBlocks, systemBlocksToParams, wireTtl } from "./system-blocks.ts";
import type { SystemSplitOptions } from "./system-blocks.ts";
import { applyAssistantMarker, applyUserMarker, selectMarkerIndices } from "./placement.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";

interface PlanRequestInput {
  systemParts: readonly (string | undefined)[];
  entries: readonly TranscriptEntry[];
  ttl: TtlContext;
  system: Omit<SystemSplitOptions, "boundaryMarker" | "billingHeaderPrefix">;
  placement: Omit<PlacementInput, "entries" | "whitespaceUnstampable">;
  scopeRefused?: boolean;
  /** Wybór indeksów wiadomości; domyślnie reguły pierwowzoru (`selectMarkerIndices`). */
  selectMarkers?: (input: PlacementInput) => Placement;
}

interface PlannedRequest {
  system: TextBlockParam[];
  messages: MessageParam[];
  systemTtl: TtlDecision;
  messagesTtl: Ttl | undefined;
  requiredBetas: string[];
  /** Żądanie niesie znaczniki cache; przy wyłączonym cache nie ma znaczników ani bet. */
  caching: boolean;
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
}

/** Kolejność pierwszeństwa: znacznik żądania, ostatnia wiadomość, bloki systemu, przypięcie rozwidlenia albo drugi slot. */
function allotMarkers(limit: number, wanted: MarkerCounts): MarkerCounts {
  let left = Math.max(0, limit);
  const take = (count: number): number => {
    const kept = Math.min(count, left);
    left -= kept;
    return kept;
  };
  return { request: take(wanted.request), last: take(wanted.last), system: take(wanted.system), extra: take(wanted.extra) };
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
  };
}

/** Wpis api_system trafia na drut jako wiadomość roli `system` w miejscu z historii (pierwowzór: `qye`). */
function transcriptMessages(entries: readonly TranscriptEntry[], placement: Placement, control: CacheControl | undefined, whitespaceUnstampable: boolean): MessageParam[] {
  return entries.map((entry, index): MessageParam => {
    const marked = placement.markerIndices.has(index) ? control : undefined;
    if (entry.type === "assistant") return { role: "assistant", content: applyAssistantMarker(entry.message.content, marked, whitespaceUnstampable) };
    const content = applyUserMarker(entry.message.content, marked);
    return entry.type === "user" ? { role: "user", content } : ({ role: "system", content } as unknown as MessageParam);
  });
}

/** Wyłączone cache oznacza brak znaczników i bet. Łączna liczba znaczników nie przekracza limitu API. */
function planRequest(input: PlanRequestInput, keys: CacheKeys, oneHourBeta: string = ONE_HOUR_BETA): PlannedRequest {
  const systemTtl = resolveTtl(keys, input.ttl);
  const caching = input.placement.cachingEnabled && systemTtl.reason !== "caching_disabled" && !keys.simulateProxy;
  const messagesTtl = resolveMessagesTtl(keys, systemTtl.ttl, caching);
  const split = splitSystemBlocks(input.systemParts, { ...input.system, boundaryMarker: keys.boundaryMarker, billingHeaderPrefix: keys.billingHeaderPrefix });
  const scoped = systemBlocksToParams(split.blocks, { caching, ttl: systemTtl.ttl, scopeRefused: input.scopeRefused === true });
  const select = input.selectMarkers ?? selectMarkerIndices;
  const selected = select({ ...input.placement, entries: input.entries, cachingEnabled: caching, whitespaceUnstampable: keys.whitespaceUnstampable });
  const onWire = wireTtl(messagesTtl);
  const control: CacheControl | undefined = caching && messagesTtl !== undefined ? { type: "ephemeral", ...(onWire !== undefined && { ttl: onWire }) } : undefined;
  const wanted = wantedMarkers(input, caching, scoped, selected, control !== undefined);
  const kept = allotMarkers(Math.min(keys.maxBreakpoints, API_MAX_BREAKPOINTS), wanted);
  const system = keepSystemMarkers(scoped, kept.system);
  const placement = trimPlacement(selected, kept, wanted);
  const messages = transcriptMessages(input.entries, placement, control, keys.whitespaceUnstampable);
  const requiredBetas = caching && (systemTtl.ttl === "1h" || messagesTtl === "1h") ? [oneHourBeta] : [];
  return { system, messages, systemTtl, messagesTtl, requiredBetas, caching };
}

export { ONE_HOUR_BETA, planRequest };
export type { PlanRequestInput, PlannedRequest };
