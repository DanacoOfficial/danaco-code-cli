// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { envBoolean, envList, envNumber, envString } from "../config/env.ts";
import type { EnvSource } from "../config/env.ts";

type Ttl = "5m" | "1h";
type PolicyMode = "economical" | "balanced" | "aggressive";

interface CacheKeys {
  maxBreakpoints: number;
  ttlShort: Ttl;
  ttlLong: Ttl;
  readMultiplier: number;
  write5mMultiplier: number;
  write1hMultiplier: number;
  policy: PolicyMode;
  segments: string[];
  t1MinAgeTurns: number;
  forecastAlpha: number;
  stabilityWindow: number;
  ledgerRetention: number;
  charsPerToken: number;
  panelRefreshMs: number;
  explain: boolean;
  hash: "sha256" | "blake2b256";
}

const FULL_PREFIX = "DANACO_CODE_CLI_CACHE_";
const SHORT_PREFIX = "DANACO_CACHE_";

function pick(env: EnvSource, name: string): EnvSource {
  const short = env[SHORT_PREFIX + name];
  const full = env[FULL_PREFIX + name];
  return { [name]: short === undefined || short === "" ? full : short };
}

function readString(env: EnvSource, name: string, fallback: string): string {
  return envString(pick(env, name), name, fallback);
}

function readNumber(env: EnvSource, name: string, fallback: number): number {
  return envNumber(pick(env, name), name, fallback);
}

function readBoolean(env: EnvSource, name: string, fallback: boolean): boolean {
  return envBoolean(pick(env, name), name, fallback);
}

function readList(env: EnvSource, name: string, fallback: string[]): string[] {
  return envList(pick(env, name), name, fallback);
}

function asTtl(value: string, fallback: Ttl): Ttl {
  return value === "5m" || value === "1h" ? value : fallback;
}

function asPolicy(value: string): PolicyMode {
  return value === "economical" || value === "aggressive" ? value : "balanced";
}

function asHash(value: string): "sha256" | "blake2b256" {
  return value === "blake2b256" ? "blake2b256" : "sha256";
}

function resolveCacheKeys(env: EnvSource = process.env): CacheKeys {
  return {
    maxBreakpoints: readNumber(env, "MAX_BREAKPOINTS", 4),
    ttlShort: asTtl(readString(env, "TTL_SHORT", "5m"), "5m"),
    ttlLong: asTtl(readString(env, "TTL_LONG", "1h"), "1h"),
    readMultiplier: readNumber(env, "READ_MULTIPLIER", 0.1),
    write5mMultiplier: readNumber(env, "WRITE_5M_MULTIPLIER", 1.25),
    write1hMultiplier: readNumber(env, "WRITE_1H_MULTIPLIER", 2),
    policy: asPolicy(readString(env, "POLICY", "balanced")),
    segments: readList(env, "SEGMENTS", ["T0", "T1", "T2"]),
    t1MinAgeTurns: readNumber(env, "T1_MIN_AGE_TURNS", 3),
    forecastAlpha: readNumber(env, "FORECAST_ALPHA", 0.3),
    stabilityWindow: readNumber(env, "STABILITY_WINDOW", 20),
    ledgerRetention: readNumber(env, "LEDGER_RETENTION", 1000),
    charsPerToken: readNumber(env, "ESTIMATOR_CHARS_PER_TOKEN", 3.6),
    panelRefreshMs: readNumber(env, "PANEL_REFRESH_MS", 500),
    explain: readBoolean(env, "EXPLAIN", true),
    hash: asHash(readString(env, "HASH", "sha256")),
  };
}

export { FULL_PREFIX, SHORT_PREFIX, resolveCacheKeys };
export type { CacheKeys, PolicyMode, Ttl };
