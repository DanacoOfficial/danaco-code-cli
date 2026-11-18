// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { envBoolean, envList, envNumber, envOptional, envString } from "./env.ts";
import type { EnvSource } from "./env.ts";

export type GatewayRole = "main" | "background";

export interface GatewayConfig {
  url: string;
  role: GatewayRole;
  session: string | undefined;
}

export interface RetryConfig {
  maxRetries: number;
  backoffCapSeconds: number;
  jitterMin: number;
  jitterMax: number;
}

export interface CacheConfig {
  maxBreakpoints: number;
  ttlShort: string;
  ttlLong: string;
  segments: string[];
}

export interface Config {
  apiVersion: string;
  gateway: GatewayConfig;
  retry: RetryConfig;
  cache: CacheConfig;
  redactToken: boolean;
}

export function resolveConfig(env: EnvSource = process.env): Config {
  const role = envString(env, "DANACO_GATEWAY_ROLE", "main");
  return {
    apiVersion: envString(env, "DANACO_API_VERSION", "2023-06-01"),
    gateway: {
      url: envString(env, "DANACO_GATEWAY_URL", "http://127.0.0.1:18480"),
      role: role === "background" ? "background" : "main",
      session: envOptional(env, "DANACO_GATEWAY_SESSION"),
    },
    retry: {
      maxRetries: envNumber(env, "DANACO_MAX_RETRIES", 2),
      backoffCapSeconds: envNumber(env, "DANACO_RETRY_BACKOFF_CAP_S", 8),
      jitterMin: envNumber(env, "DANACO_RETRY_JITTER_MIN", 0.75),
      jitterMax: envNumber(env, "DANACO_RETRY_JITTER_MAX", 1),
    },
    cache: {
      maxBreakpoints: envNumber(env, "DANACO_CACHE_MAX_BREAKPOINTS", 4),
      ttlShort: envString(env, "DANACO_CACHE_TTL_SHORT", "5m"),
      ttlLong: envString(env, "DANACO_CACHE_TTL_LONG", "1h"),
      segments: envList(env, "DANACO_CACHE_SEGMENTS", ["T0", "T1", "T2"]),
    },
    redactToken: envBoolean(env, "DANACO_LOG_REDACT_TOKEN", true),
  };
}
