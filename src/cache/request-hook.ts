// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zaczep, który przed wysłaniem nakłada znaczniki cache na treść żądania według pierwowzoru.

import type { MessageCreateParams, MessageParam, TextBlockParam } from "../sdk/types.ts";
import { IDENTITY_SET } from "../sdk/auth-contract.ts";
import type { CacheKeys } from "./keys.ts";
import { canMarkTool } from "./tool-markers.ts";
import type { MarkableTool } from "./tool-markers.ts";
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
  estimate?: (text: string) => number;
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

const MCP_TOOL_PREFIX = "mcp__";

/** Beta wymagana przez znacznik o zasięgu global (pierwowzór: Q1e). */
const SCOPE_BETA = "prompt-caching-scope-2026-01-05";

/** Tożsamość obiektu wiadomości pełni rolę uuid punktu rozwidlenia z pierwowzoru. */
const forkPoints = new WeakSet<MessageParam>();

/** Ostatnia wiadomość odziedziczonej historii staje się punktem rozwidlenia. */
function pinForkPoint(history: readonly MessageParam[]): void {
  const last = history.at(-1);
  if (last !== undefined) forkPoints.add(last);
}

function forkPointOf(messages: readonly MessageParam[]): number {
  return messages.findLastIndex((message) => forkPoints.has(message));
}

function systemInput(system: MessageCreateParams["system"], boundaryMarker: string): SystemInput {
  if (system === undefined) return { parts: [], instructionBlocks: new Set() };
  if (typeof system !== "string") return { parts: system.map((block: TextBlockParam) => block.text), instructionBlocks: new Set() };
  const parsed = parseSystemPrompt(system, boundaryMarker);
  return { parts: parsed.parts, instructionBlocks: new Set(parsed.instructions === undefined ? [] : [parsed.instructions]) };
}

/** Narzędzia MCP poprzedzają system w prefiksie, więc wyłączają zasięg global (pierwowzór). */
function hasAccountTools(tools: readonly MarkableTool[]): boolean {
  return tools.some((tool) => tool.name.startsWith(MCP_TOOL_PREFIX) && canMarkTool(tool));
}

function toEntries(messages: readonly MessageParam[]): TranscriptEntry[] {
  return messages.map((message, index) => ({ type: message.role, uuid: String(index), message: { content: message.content } }));
}

/** Pozostałe pola żądania zostają bez zmian. */
function applyRequestPlan(
  params: MessageCreateParams,
  keys: CacheKeys,
  options: RequestHookOptions = {},
): RequestHookResult {
  const tools = (params.tools ?? []) as MarkableTool[];
  const system = systemInput(params.system, keys.boundaryMarker);
  const forkIndex = forkPointOf(params.messages);
  const apiSystemAllowed = options.canMarkApiSystem !== false;
  const plan = planRequest(
    {
      systemParts: system.parts,
      tools,
      entries: toEntries(params.messages),
      ttl: {
        querySource: options.querySource ?? "sdk",
        subscriber: false,
        usingOverage: false,
        ...options.ttl,
      },
      system: { projectBlocks: IDENTITY_SET, instructionBlocks: system.instructionBlocks, globalStrategy: true, skipGlobalCacheForSystemPrompt: hasAccountTools(tools) },
      placement: {
        cachingEnabled: true,
        skipCacheWrite: options.skipCacheWrite ?? false,
        canMarkApiSystem: apiSystemAllowed && !keys.simulateProxy,
        forkCachePin: forkIndex >= 0,
        requestLevelMarker: options.requestLevelMarker === true,
        forkPinStepBack: false,
        ...(forkIndex >= 0 ? { forkPointUuid: String(forkIndex) } : {}),
      },
      tailTerms: {
        proxyDemoted: !apiSystemAllowed,
        experimentalBetasDisabled: false,
        simulateProxyUsage: keys.simulateProxy,
        skipMessageCacheMarkers: false,
      },
      ...(options.scopeRefused !== undefined ? { scopeRefused: options.scopeRefused } : {}),
      ...(options.selectMarkers !== undefined ? { selectMarkers: options.selectMarkers } : {}),
      estimate: options.estimate ?? ((text) => Math.ceil(text.length / keys.charsPerToken)),
    },
    keys,
  );
  const scoped = plan.system.some((block) => block.cache_control?.scope === "global");
  const betas = [...new Set([...(params.betas ?? []), ...plan.requiredBetas, ...(scoped ? [SCOPE_BETA] : [])])];
  const next: MessageCreateParams = {
    ...params,
    system: plan.system,
    messages: plan.messages,
    ...(params.tools !== undefined ? { tools: plan.tools as MessageCreateParams["tools"] & object } : {}),
    ...(betas.length > 0 ? { betas } : {}),
  };
  return { params: next, plan };
}

export { SCOPE_BETA, applyRequestPlan, pinForkPoint };
export type { RequestHookOptions, RequestHookResult };
