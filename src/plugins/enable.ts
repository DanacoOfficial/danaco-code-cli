// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Rozstrzyga, czy odnaleziony plugin ma zostać załadowany: katalog wskazany wprost jest włączony
// zawsze, a plugin z kontenera tylko gdy wymienia go lista `enabledPlugins`. Przedrostek `-`/`!`
// wyłącza, a ostatnie dopasowanie przeważa; przy braku dopasowania dla kontenera decyzja to NIE.

import { parsePluginRef } from "./marketplace.ts";

type PluginOrigin = "dir" | "container" | "builtin";

interface EnableInput {
  name: string;
  marketplace?: string;
  origin: PluginOrigin;
  enabled: readonly string[];
}

interface EnableDecision {
  enabled: boolean;
  reason: string;
}

function entryMatches(entry: string, name: string, marketplace?: string): { matched: boolean; off: boolean } {
  const off = entry.startsWith("-") || entry.startsWith("!");
  const ref = parsePluginRef(off ? entry.slice(1) : entry);
  if (ref.name !== name) return { matched: false, off };
  if (ref.marketplace !== undefined && ref.marketplace !== marketplace) return { matched: false, off };
  return { matched: true, off };
}

function decideEnable(input: EnableInput): EnableDecision {
  if (input.origin === "dir") return { enabled: true, reason: "explicit plugin directory" };
  if (input.origin === "builtin") return { enabled: true, reason: "built-in tool plugin" };
  let decision: EnableDecision = { enabled: false, reason: "not listed in enabledPlugins" };
  for (const entry of input.enabled) {
    const match = entryMatches(entry, input.name, input.marketplace);
    if (!match.matched) continue;
    decision = match.off
      ? { enabled: false, reason: `disabled by enabledPlugins entry '${entry}'` }
      : { enabled: true, reason: `enabled by enabledPlugins entry '${entry}'` };
  }
  return decision;
}

function evaluateEnable<T extends { name: string; marketplace?: string; origin: PluginOrigin }>(
  candidates: readonly T[],
  enabled: readonly string[],
): { candidate: T; decision: EnableDecision }[] {
  return candidates.map((candidate) => ({
    candidate,
    decision: decideEnable({
      name: candidate.name,
      origin: candidate.origin,
      enabled,
      ...(candidate.marketplace !== undefined ? { marketplace: candidate.marketplace } : {}),
    }),
  }));
}

export { decideEnable, evaluateEnable };
export type { PluginOrigin, EnableInput, EnableDecision };
