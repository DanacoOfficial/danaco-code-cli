// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł decyzji uruchomienia subagenta (punkt rozszerzenia agent.spawn). Odpowiada za przejście
// specyfikacji przez hooki, które mogą ją odmówić, przepisać albo przepuścić dalej.

import { DanacoError } from "../shared/index.ts";
import type { AgentSpec } from "./types.ts";

// --- Hook i jego wynik ---
/** Wynik jednego hooka: odmowa z powodem, przepisanie wybranych pól albo przepuszczenie dalej. */
type SpawnHookResult = { deny: string } | { rewrite: Partial<AgentSpec> } | { pass: true };

/** Hook punktu agent.spawn: na podstawie bieżącej specyfikacji zwraca decyzję o uruchomieniu. */
interface SpawnHook {
  apply(spec: AgentSpec): SpawnHookResult;
}

/**
 * Decyzja końcowa: uruchom z finalną specyfikacją i listą przepisanych pól albo odmów z powodem.
 */
type SpawnDecision =
  | { type: "spawn"; spec: AgentSpec; rewritten: string[] }
  | { type: "deny"; reason: string };

// --- Rozstrzygnięcie uruchomienia ---
/**
 * Przeprowadza specyfikację przez kolejne hooki. Odmowa przy przerwanym sygnale rzuca błąd;
 * hook bez decyzji liczy się jak odmowa, a przepisania scalane są kolejno z zapisem zmian pól.
 */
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

// --- Rozróżnienie przerwania od interrupcji ---
/** Zwraca true, gdy sygnał jest przerwany, a jego powód nie jest interrupcją użytkownika. */
function isHardAbort(aborted: boolean, reason: string | undefined): boolean {
  return aborted && reason !== "interrupt";
}

export { resolveSpawn, isHardAbort };
export type { SpawnHook, SpawnHookResult, SpawnDecision };
