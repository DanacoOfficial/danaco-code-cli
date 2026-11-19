// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wybór czasu życia znacznika (5 minut albo 1 godzina) według łańcucha decyzji z pierwowzoru:
// wymuszenie, zmienne, ustawienia, agent, subskrypcja, lista dozwolonych źródeł.

import type { CacheKeys, Ttl } from "./keys.ts";

type TtlReason =
  | "force_5m_env"
  | "env"
  | "setting"
  | "agent_frontmatter"
  | "enable_1h_env"
  | "default"
  | "live_5m_cache"
  | "subscriber"
  | "caching_disabled";

interface TtlContext {
  querySource: string;
  subscriber: boolean;
  usingOverage: boolean;
  agentFrontmatterTtl?: Ttl;
  settingTtlMain?: Ttl;
  settingTtlSubagent?: Ttl;
  live5mModel?: boolean;
  cachingDisabledForModel?: boolean;
}

interface TtlDecision {
  ttl: Ttl;
  reason: TtlReason;
}

/** Nazwa modelu jest porównywana z listą wyłączonych rodzin bez rozróżniania wielkości liter. */
function cachingDisabledForModel(model: string, keys: CacheKeys): boolean {
  const lower = model.toLowerCase();
  return keys.disabledModelFamilies.some((family) => family !== "" && lower.includes(family.toLowerCase()));
}

/** Gwiazdka na końcu wzorca oznacza prefiks. */
function matchesSource(source: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => (pattern.endsWith("*") ? source.startsWith(pattern.slice(0, -1)) : source === pattern));
}

/** Źródło resume_cache_warm jest traktowane jak sdk. */
function isMainThreadSource(source: string, keys: CacheKeys): boolean {
  return matchesSource(source === "resume_cache_warm" ? "sdk" : source, keys.oneHourSources);
}

/** Kolejność sprawdzeń jest zgodna z pierwowzorem. */
function resolveTtl(keys: CacheKeys, context: TtlContext): TtlDecision {
  if (context.cachingDisabledForModel === true) return { ttl: keys.ttlShort, reason: "caching_disabled" };
  if (keys.ttlForce5m) return { ttl: "5m", reason: "force_5m_env" };
  const source = context.querySource === "resume_cache_warm" ? "sdk" : context.querySource;
  const main = isMainThreadSource(source, keys);
  const fromEnv = main ? keys.ttlMain : keys.ttlSubagent;
  if (fromEnv !== undefined) return { ttl: fromEnv, reason: "env" };
  const fromSetting = main ? context.settingTtlMain : context.settingTtlSubagent;
  if (fromSetting !== undefined) return { ttl: fromSetting, reason: "setting" };
  if (context.agentFrontmatterTtl !== undefined && !(context.agentFrontmatterTtl === "1h" && context.usingOverage))
    return { ttl: context.agentFrontmatterTtl, reason: "agent_frontmatter" };
  if (keys.enable1h) return { ttl: "1h", reason: "enable_1h_env" };
  if (!context.subscriber || context.usingOverage) return { ttl: "5m", reason: "default" };
  if (!main) return { ttl: "5m", reason: "default" };
  if (context.live5mModel === true) return { ttl: "5m", reason: "live_5m_cache" };
  return { ttl: "1h", reason: "subscriber" };
}

/** Nadpisanie z konfiguracji wygrywa, a przy systemie 1h wiadomości dostają 5m. */
function resolveMessagesTtl(keys: CacheKeys, systemTtl: Ttl, markersEnabled: boolean): Ttl | undefined {
  if (!markersEnabled) return undefined;
  if (keys.ttlMessages !== undefined) return keys.ttlMessages;
  return systemTtl === "1h" ? "5m" : systemTtl;
}

/**
 * Transkrypt z 5m przy systemie 1h zachowuje 5m; system 1h daje 1h, w innym razie brak pola ttl.
 */
function transcriptMarkerTtl(systemTtl: Ttl, transcriptTtl: Ttl | undefined): Ttl | undefined {
  if (transcriptTtl === "5m" && systemTtl === "1h") return "5m";
  return systemTtl === "1h" ? "1h" : undefined;
}

function requiresOneHourBeta(ttl: Ttl): boolean {
  return ttl === "1h";
}

export { cachingDisabledForModel, isMainThreadSource, matchesSource, requiresOneHourBeta, resolveMessagesTtl, resolveTtl, transcriptMarkerTtl };
export type { TtlContext, TtlDecision, TtlReason };
