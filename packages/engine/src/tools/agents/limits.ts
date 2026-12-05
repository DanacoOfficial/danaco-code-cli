// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/limits.ts
// Responsibility:   moduł definiuje grupę zmiennych AGENT sterującą głębokością zagnieżdżenia, współbieżnością i liczbą agentów na sesję, sprawdza limity uruchomienia subagenta oraz rozstrzyga poziom wysiłku modelu, w tym wartości względne lower i higher względem agenta nadrzędnego.
// Dependencies:     moduł korzysta z funkcji definicji i odczytu grupy zmiennych, z typu poziomu wysiłku oraz z typów współdzielonych opisujących ustawienia wysiłku, limity i zużycie uruchomień.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource, Values } from "@danaco-code-cli/config/index.ts";
import type { Effort } from "../../agents/types.ts";
import type { EffortSetting, LimitCheck, SpawnLimits, SpawnUsage } from "../../agents/shared-types.ts";

/**
 * Definicja grupy zmiennych środowiskowych AGENT sterującej uruchamianiem subagentów. Limit o
 * wartości zero oznacza brak egzekwowania danego ograniczenia.
 */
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

/** Znormalizowane wartości grupy zmiennych AGENT sterującej uruchamianiem subagentów. */
type AgentToolLimits = Values<typeof AGENT_TOOL.members>;

/** Porządek poziomów wysiłku modelu od najniższego do najwyższego. */
const EFFORT_ORDER: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * Odczytuje grupę zmiennych AGENT z podanego źródła środowiska i zwraca znormalizowane limity.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy.
 * @returns Struktura limitów narzędzia Agent.
 */
function readAgentToolLimits(env: EnvSource): AgentToolLimits {
  return readGroup(AGENT_TOOL, env);
}

/**
 * Wyodrębnia z limitów narzędzia Agent limity uruchomienia subagenta: głębokość zagnieżdżenia,
 * współbieżność i liczbę agentów na sesję.
 *
 * @param limits Limity narzędzia Agent.
 * @returns Struktura limitów uruchomienia subagenta.
 */
function spawnLimitsOf(limits: AgentToolLimits): SpawnLimits {
  return { maxDepth: limits.MAX_SPAWN_DEPTH, maxConcurrent: limits.MAX_CONCURRENT, maxPerSession: limits.MAX_PER_SESSION };
}

/**
 * Buduje komunikat o przekroczeniu limitu głębokości zagnieżdżenia subagentów, podając bieżącą
 * głębokość i limit oraz wskazówkę dalszego postępowania.
 *
 * @param usage Bieżące zużycie uruchomień z głębokością zagnieżdżenia.
 * @param limits Limity uruchomienia subagenta.
 * @returns Komunikat opisujący przekroczenie limitu głębokości.
 */
function depthMessage(usage: SpawnUsage, limits: SpawnLimits): string {
  return "Subagent nesting limit reached (depth " + String(usage.depth) + " of " + String(limits.maxDepth) +
    "). Complete this task directly using your tools instead of spawning another agent. If deeper nesting is required, raise DANACO_CODE_CLI_AGENT_MAX_SPAWN_DEPTH.";
}

/**
 * Sprawdza limity uruchomienia subagenta w kolejności: głębokość zagnieżdżenia, współbieżność i
 * liczba agentów na sesję. Pierwszy przekroczony limit zatrzymuje uruchomienie wraz z komunikatem.
 *
 * @param limits Limity uruchomienia subagenta.
 * @param usage Bieżące zużycie uruchomień.
 * @returns Wynik kontroli zezwalający na uruchomienie albo wskazujący przekroczony limit i komunikat.
 */
function checkSpawnLimits(limits: SpawnLimits, usage: SpawnUsage): LimitCheck {
  if (limits.maxDepth > 0 && usage.depth >= limits.maxDepth)
    return { allowed: false, limit: "maxDepth", message: depthMessage(usage, limits) };
  if (limits.maxConcurrent > 0 && usage.concurrent >= limits.maxConcurrent)
    return { allowed: false, limit: "maxConcurrent", message: "Concurrent agent limit reached (" + String(usage.concurrent) + " of " + String(limits.maxConcurrent) + "); wait for one to finish or stop one." };
  if (limits.maxPerSession > 0 && usage.perSession >= limits.maxPerSession)
    return { allowed: false, limit: "maxPerSession", message: "Session agent limit reached (" + String(usage.perSession) + " of " + String(limits.maxPerSession) + ")." };
  return { allowed: true };
}

/**
 * Ustala bieżącą głębokość zagnieżdżenia na podstawie środowiska: proces agenta w tle oznaczony
 * zmienną DANACO_SUBAGENT jest na głębokości pierwszej, a sesja główna na głębokości zerowej.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Głębokość zagnieżdżenia równa jeden dla procesu agenta w tle albo zero dla sesji głównej.
 */
function currentDepth(env: EnvSource): number {
  return env["DANACO_SUBAGENT"] === "1" ? 1 : 0;
}

/**
 * Rozstrzyga poziom wysiłku modelu: wartość bezwzględna przekazywana jest wprost, a wartość względna
 * lower albo higher przesuwa poziom o jeden stopień względem agenta nadrzędnego, z ograniczeniem do
 * dostępnego zakresu. Gdy rozwiązywanie względne jest wyłączone, zwracany jest poziom agenta
 * nadrzędnego.
 *
 * @param parent Poziom wysiłku agenta nadrzędnego.
 * @param setting Ustawienie wysiłku: wartość bezwzględna albo względna lower lub higher.
 * @param relativeEnabled Wartość logiczna włączająca rozwiązywanie wartości względnych.
 * @returns Rozstrzygnięty poziom wysiłku modelu.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
