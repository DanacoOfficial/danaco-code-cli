// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł polityki TTL. Odpowiada za wybór czasu życia znacznika (5m albo 1h) według
// łańcucha decyzji pierwowzoru: wymuszenie, zmienne, ustawienia, frontmatter agenta,
// włączenie 1h, subskrypcja i overage, allowlista źródeł oraz osobny TTL wiadomości.

import type { CacheKeys, Ttl } from "./keys.ts";

// --- Kontekst decyzji i wynik z powodem ---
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

// --- Dopasowanie źródła zapytania do wzorców allowlisty ---
function matchesSource(source: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => (pattern.endsWith("*") ? source.startsWith(pattern.slice(0, -1)) : source === pattern));
}

function isMainThreadSource(source: string, keys: CacheKeys): boolean {
  return matchesSource(source === "resume_cache_warm" ? "sdk" : source, keys.oneHourSources);
}

// --- Łańcuch decyzji TTL dla systemu i transkryptu ---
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

// --- TTL wiadomości, TTL transkryptu klasyfikatora i wymóg bety dla 1h ---
function resolveMessagesTtl(keys: CacheKeys, systemTtl: Ttl, markersEnabled: boolean): Ttl | undefined {
  if (!markersEnabled) return undefined;
  if (keys.ttlMessages !== undefined) return keys.ttlMessages;
  return systemTtl === "1h" ? "5m" : systemTtl;
}

function transcriptMarkerTtl(systemTtl: Ttl, transcriptTtl: Ttl | undefined): Ttl | undefined {
  if (transcriptTtl === "5m" && systemTtl === "1h") return "5m";
  return systemTtl === "1h" ? "1h" : undefined;
}

function requiresOneHourBeta(ttl: Ttl): boolean {
  return ttl === "1h";
}

export { isMainThreadSource, matchesSource, requiresOneHourBeta, resolveMessagesTtl, resolveTtl, transcriptMarkerTtl };
export type { TtlContext, TtlDecision, TtlReason };
