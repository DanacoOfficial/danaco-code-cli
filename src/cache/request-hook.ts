// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zaczep, który przed wysłaniem nakłada znaczniki cache na treść żądania według pierwowzoru.

import type { MessageCreateParams, MessageParam, TextBlockParam } from "../sdk/types.ts";
import { IDENTITY_SET } from "../sdk/auth-contract.ts";
import type { CacheKeys } from "./keys.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";
import type { TtlContext } from "./ttl-policy.ts";
import { parseSystemPrompt } from "./system-blocks.ts";
import { planRequest } from "./planner.ts";
import type { PlannedRequest } from "./planner.ts";

/** `canMarkApiSystem` ma wartość `false` po odmowie znacznika na ogonie api_system. */
interface RequestHookOptions {
  querySource?: string;
  ttl?: Partial<TtlContext>;
  scopeRefused?: boolean;
  skipCacheWrite?: boolean;
  canMarkApiSystem?: boolean;
  requestLevelMarker?: boolean;
  selectMarkers?: (input: PlacementInput) => Placement;
}

interface RequestHookResult {
  params: MessageCreateParams;
  plan: PlannedRequest;
}

interface SystemInput {
  parts: string[];
  instructionBlocks: Set<string>;
}

/** Beta wymagana przez znacznik o zasięgu global (pierwowzór: Q1e). */
const SCOPE_BETA = "prompt-caching-scope-2026-01-05";

function systemInput(system: MessageCreateParams["system"], boundaryMarker: string): SystemInput {
  if (system === undefined) return { parts: [], instructionBlocks: new Set() };
  if (typeof system !== "string") return { parts: system.map((block: TextBlockParam) => block.text), instructionBlocks: new Set() };
  const parsed = parseSystemPrompt(system, boundaryMarker);
  return { parts: parsed.parts, instructionBlocks: new Set(parsed.instructions === undefined ? [] : [parsed.instructions]) };
}

/** Wiadomość roli `system` jest wpisem api_system pierwowzoru. */
function toEntries(messages: readonly MessageParam[]): TranscriptEntry[] {
  return messages.map((message, index) => ({ type: (message.role as string) === "system" ? "api_system" : message.role, uuid: String(index), message: { content: message.content } }));
}

/**
 * Pozostałe pola żądania zostają bez zmian. Przypięcie punktu rozwidlenia odpowiada fladze
 * `tengu_basalt_spur` pierwowzoru (domyślnie wyłączonej); betę zasięgu pierwowzór dokłada przy
 * strategii globalnej bez względu na narzędzia MCP, a pomija ją po odmowie.
 */
function applyRequestPlan(
  params: MessageCreateParams,
  keys: CacheKeys,
  options: RequestHookOptions = {},
): RequestHookResult {
  const system = systemInput(params.system, keys.boundaryMarker);
  const apiSystemAllowed = options.canMarkApiSystem !== false;
  const plan = planRequest(
    {
      systemParts: system.parts,
      entries: toEntries(params.messages),
      ttl: {
        querySource: options.querySource ?? "sdk",
        subscriber: false,
        usingOverage: false,
        ...options.ttl,
      },
      system: { projectBlocks: IDENTITY_SET, instructionBlocks: system.instructionBlocks, globalStrategy: true },
      placement: {
        cachingEnabled: true,
        skipCacheWrite: options.skipCacheWrite ?? false,
        canMarkApiSystem: apiSystemAllowed && !keys.simulateProxy,
        forkCachePin: keys.forkPin,
        requestLevelMarker: options.requestLevelMarker === true,
        forkPinStepBack: false,
      },
      ...(options.scopeRefused !== undefined ? { scopeRefused: options.scopeRefused } : {}),
      ...(options.selectMarkers !== undefined ? { selectMarkers: options.selectMarkers } : {}),
    },
    keys,
  );
  const scoped = plan.caching && options.scopeRefused !== true;
  const betas = [...new Set([...(params.betas ?? []), ...plan.requiredBetas, ...(scoped ? [SCOPE_BETA] : [])])];
  const next: MessageCreateParams = {
    ...params,
    system: plan.system,
    messages: plan.messages,
    ...(betas.length > 0 ? { betas } : {}),
  };
  return { params: next, plan };
}

export { SCOPE_BETA, applyRequestPlan };
export type { RequestHookOptions, RequestHookResult };
