// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Decyzja o uruchomieniu subagenta (agent.spawn): hooki mogą odmówić lub zmienić pola.

import { DanacoError } from "../shared/index.ts";
import type { AgentSpec } from "./types.ts";

type SpawnHookResult = { deny: string } | { rewrite: Partial<AgentSpec> } | { pass: true };

interface SpawnHook {
  apply(spec: AgentSpec): SpawnHookResult;
}

type SpawnDecision =
  | { type: "spawn"; spec: AgentSpec; rewritten: string[] }
  | { type: "deny"; reason: string };

/** Hook bez decyzji jest traktowany jak odmowa. */
function resolveSpawn(spec: AgentSpec, hooks: SpawnHook[], aborted: boolean): SpawnDecision {
  let current = spec;
  const rewritten: string[] = [];
  for (const hook of hooks) {
    const result = hook.apply(current);
    if ("deny" in result) {
      if (aborted) {
        const message = "The spawn was aborted before a hook denial could resolve.";
        throw new DanacoError("agent_spawn_aborted", message);
      }
      return { type: "deny", reason: result.deny };
    }
    if ("rewrite" in result) {
      const before = current as unknown as Record<string, unknown>;
      const patch = result.rewrite as unknown as Record<string, unknown>;
      for (const key of Object.keys(patch)) if (before[key] !== patch[key]) rewritten.push(key);
      current = { ...current, ...result.rewrite };
      continue;
    }
    if ("pass" in result && result.pass === true) continue;
    return { type: "deny", reason: "A spawn hook answered without passing the spawn on." };
  }
  return { type: "spawn", spec: current, rewritten };
}

function isHardAbort(aborted: boolean, reason: string | undefined): boolean {
  return aborted && reason !== "interrupt";
}

export { resolveSpawn, isHardAbort };
export type { SpawnHook, SpawnHookResult, SpawnDecision };
