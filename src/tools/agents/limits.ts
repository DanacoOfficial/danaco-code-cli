// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Limity narzędzia Agent: konfigurowalna głębokość zagnieżdżenia, współbieżność i liczba agentów na
// sesję oraz rozwiązanie wysiłku lower/higher względem rodzica, jak w pierwowzorze.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";
import type { Effort } from "../../agents/types.ts";
import type { EffortSetting, LimitCheck, SpawnLimits, SpawnUsage } from "../../agents/shared-types.ts";

/** Grupa AGENT (rozszerzenie A1); limit równy zero nie jest egzekwowany. */
const AGENT_TOOL = defineGroup("AGENT", {
  MAX_SPAWN_DEPTH: { kind: "number", fallback: 1 },
  MAX_CONCURRENT: { kind: "number", fallback: 5 },
  MAX_PER_SESSION: { kind: "number", fallback: 0 },
  SYNC_DEFAULT: { kind: "boolean", fallback: false },
  SYNC_WAIT_MAX_S: { kind: "number", fallback: 1800 },
  FORK_ENABLE: { kind: "boolean", fallback: true },
  REMOTE_ENABLE: { kind: "boolean", fallback: false },
  MODEL_FORCE: { kind: "string", fallback: "" },
  HANDBACK_ENABLE: { kind: "boolean", fallback: true },
});

type AgentToolLimits = Values<typeof AGENT_TOOL.members>;

const EFFORT_ORDER: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

function readAgentToolLimits(env: EnvSource): AgentToolLimits {
  return readGroup(AGENT_TOOL, env);
}

function spawnLimitsOf(limits: AgentToolLimits): SpawnLimits {
  return { maxDepth: limits.MAX_SPAWN_DEPTH, maxConcurrent: limits.MAX_CONCURRENT, maxPerSession: limits.MAX_PER_SESSION };
}

function depthMessage(usage: SpawnUsage, limits: SpawnLimits): string {
  return "Subagent nesting limit reached (depth " + String(usage.depth) + " of " + String(limits.maxDepth) +
    "). Complete this task directly using your tools instead of spawning another agent. If deeper nesting is required, raise DANACO_AGENT_MAX_SPAWN_DEPTH.";
}

/** Pierwszy przekroczony limit (głębokość, współbieżność, sesja) zatrzymuje spawn z powodem. */
function checkSpawnLimits(limits: SpawnLimits, usage: SpawnUsage): LimitCheck {
  if (limits.maxDepth > 0 && usage.depth >= limits.maxDepth)
    return { allowed: false, limit: "maxDepth", message: depthMessage(usage, limits) };
  if (limits.maxConcurrent > 0 && usage.concurrent >= limits.maxConcurrent)
    return { allowed: false, limit: "maxConcurrent", message: "Concurrent agent limit reached (" + String(usage.concurrent) + " of " + String(limits.maxConcurrent) + "); wait for one to finish or stop one." };
  if (limits.maxPerSession > 0 && usage.perSession >= limits.maxPerSession)
    return { allowed: false, limit: "maxPerSession", message: "Session agent limit reached (" + String(usage.perSession) + " of " + String(limits.maxPerSession) + ")." };
  return { allowed: true };
}

/** Agent w tle (DANACO_SUBAGENT=1) jest na głębokości 1, sesja główna na 0. */
function currentDepth(env: EnvSource): number {
  return env["DANACO_SUBAGENT"] === "1" ? 1 : 0;
}

/** Wartość bezwzględna przechodzi wprost; lower/higher przesuwa o poziom względem rodzica. */
function resolveEffort(parent: Effort, setting: EffortSetting, relativeEnabled: boolean): Effort {
  if (setting !== "lower" && setting !== "higher") return setting;
  if (!relativeEnabled) return parent;
  const index = EFFORT_ORDER.indexOf(parent);
  const base = index < 0 ? EFFORT_ORDER.indexOf("medium") : index;
  const shifted = setting === "lower" ? base - 1 : base + 1;
  const clamped = Math.max(0, Math.min(EFFORT_ORDER.length - 1, shifted));
  return EFFORT_ORDER[clamped] as Effort;
}

export { AGENT_TOOL, EFFORT_ORDER, checkSpawnLimits, currentDepth, depthMessage, readAgentToolLimits, resolveEffort, spawnLimitsOf };
export type { AgentToolLimits };
