// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/spawn.ts
// Responsibility:   moduł rozstrzyga sposób uruchomienia subagenta na podstawie łańcucha hooków, które mogą odmówić uruchomienia, zmienić pola specyfikacji lub przepuścić ją bez zmian.
// Dependencies:     klasa błędu z modułu shared; typ AgentSpec z modułu agents/types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import type { AgentSpec } from "./types.ts";

/**
 * Wynik pojedynczego hooka uruchomienia: odmowa z powodem, przepisanie części pól specyfikacji
 * albo przepuszczenie uruchomienia bez zmian.
 */
type SpawnHookResult = { deny: string } | { rewrite: Partial<AgentSpec> } | { pass: true };

/** Hook uruchomienia subagenta oceniający specyfikację i zwracający wynik cząstkowy. */
interface SpawnHook {
  apply(spec: AgentSpec): SpawnHookResult;
}

/**
 * Ostateczny wynik łańcucha hooków: uruchomienie z ewentualnie przepisaną specyfikacją i listą
 * zmienionych pól albo odmowa z powodem.
 */
type SpawnDecision =
  | { type: "spawn"; spec: AgentSpec; rewritten: string[] }
  | { type: "deny"; reason: string };

/**
 * Przetwarza specyfikację kolejno przez łańcuch hooków i rozstrzyga ostateczny wynik uruchomienia.
 * Hook, który nie przepuści uruchomienia bez wyraźnego przyzwolenia, jest traktowany jak odmowa.
 *
 * @param spec Wejściowa specyfikacja subagenta.
 * @param hooks Uporządkowany łańcuch hooków oceniających specyfikację.
 * @param aborted Flaga oznaczająca, że uruchomienie zostało przerwane przed rozstrzygnięciem.
 * @returns Wynik rozstrzygnięcia: spawn z ewentualnie przepisaną specyfikacją albo deny z powodem.
 * @throws DanacoError o kodzie agent_spawn_aborted, gdy hook odmawia, a uruchomienie zostało przerwane.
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

/**
 * Ustala, czy przerwanie jest przerwaniem twardym, to jest innym niż przerwanie na żądanie.
 *
 * @param aborted Flaga przerwania uruchomienia.
 * @param reason Powód przerwania; wartość "interrupt" oznacza przerwanie na żądanie.
 * @returns Wartość prawdziwa, gdy przerwanie nastąpiło i nie jest przerwaniem na żądanie.
 */
function isHardAbort(aborted: boolean, reason: string | undefined): boolean {
  return aborted && reason !== "interrupt";
}

export { resolveSpawn, isHardAbort };
export type { SpawnHook, SpawnHookResult, SpawnDecision };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
