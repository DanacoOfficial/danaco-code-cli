// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Konfiguracja bazowa: grupy zmiennych potrzebne każdemu sektorowi, złożone w jeden obiekt.

import { defineGroup, readGroup } from "./group.ts";
import type { EnvSource } from "./env.ts";
import { DanacoError } from "../shared/index.ts";

const API_GATEWAY = defineGroup("API_GATEWAY", {
  ADDRESS: { kind: "string", fallback: "127.0.0.1" },
  PORT: { kind: "number", fallback: 18480 },
  URL: { kind: "optional" },
  SCHEME: { kind: "string", fallback: "https" },
});

const SDK = defineGroup("SDK", {
  API_VERSION: { kind: "string", fallback: "2023-06-01" },
  MAX_RETRIES: { kind: "number", fallback: 2 },
  STREAM_RETRIES: { kind: "number", fallback: 0 },
  RETRY_BACKOFF_BASE_SECONDS: { kind: "number", fallback: 0.5 },
  RETRY_BACKOFF_CAP_SECONDS: { kind: "number", fallback: 8 },
  RETRY_JITTER_MIN: { kind: "number", fallback: 0.75 },
  RETRY_JITTER_MAX: { kind: "number", fallback: 1 },
});

const CACHE = defineGroup("CACHE", {
  MAX_BREAKPOINTS: { kind: "number", fallback: 4 },
  TTL_SHORT: { kind: "string", fallback: "5m" },
  TTL_LONG: { kind: "string", fallback: "1h" },
  SEGMENTS: { kind: "list", fallback: ["T0", "T1", "T2"] },
});

const AUTH = defineGroup("AUTH", {
  REDACT_LOGS: { kind: "boolean", fallback: true },
});

interface Config {
  apiVersion: string;
  gateway: { address: string; port: number; url: string };
  retry: {
    maxRetries: number;
    streamRetries: number;
    backoffBaseSeconds: number;
    backoffCapSeconds: number;
    jitterMin: number;
    jitterMax: number;
  };
  cache: { maxBreakpoints: number; ttlShort: string; ttlLong: string; segments: string[] };
  redactLogs: boolean;
}

const URL_WITH_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Normalizuje skonfigurowany adres bramy: adres bez schematu dostaje schemat domyślny, a wynik jest
 * sprawdzany jako poprawny URL. Pusty albo błędny adres kończy się czytelnym błędem konfiguracji
 * zamiast cichego undefined w ścieżce logowania.
 */
function normalizeGatewayUrl(raw: string, scheme: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") throw new DanacoError("GATEWAY_URL_EMPTY", "DANACO_API_GATEWAY_URL is set but has no value.");
  const candidate = URL_WITH_SCHEME.test(trimmed) ? trimmed : scheme + "://" + trimmed;
  try {
    return new URL(candidate).toString().replace(/\/$/, "");
  } catch {
    throw new DanacoError("GATEWAY_URL_INVALID", "DANACO_API_GATEWAY_URL is not a valid gateway URL.");
  }
}

/** DANACO_API_GATEWAY_URL ma pierwszeństwo jako adres zdalny; bez niego adres powstaje z ADDRESS:PORT. */
function gatewayUrlFrom(gateway: { ADDRESS: string; PORT: number; URL: string | undefined; SCHEME: string }): string {
  if (gateway.URL !== undefined) return normalizeGatewayUrl(gateway.URL, gateway.SCHEME);
  return "http://" + gateway.ADDRESS + ":" + gateway.PORT;
}

function resolveConfig(env: EnvSource = process.env): Config {
  const gateway = readGroup(API_GATEWAY, env);
  const sdk = readGroup(SDK, env);
  const cache = readGroup(CACHE, env);
  const auth = readGroup(AUTH, env);
  return {
    apiVersion: sdk.API_VERSION,
    gateway: { address: gateway.ADDRESS, port: gateway.PORT, url: gatewayUrlFrom(gateway) },
    retry: {
      maxRetries: sdk.MAX_RETRIES,
      streamRetries: sdk.STREAM_RETRIES,
      backoffBaseSeconds: sdk.RETRY_BACKOFF_BASE_SECONDS,
      backoffCapSeconds: sdk.RETRY_BACKOFF_CAP_SECONDS,
      jitterMin: sdk.RETRY_JITTER_MIN,
      jitterMax: sdk.RETRY_JITTER_MAX,
    },
    cache: {
      maxBreakpoints: cache.MAX_BREAKPOINTS,
      ttlShort: cache.TTL_SHORT,
      ttlLong: cache.TTL_LONG,
      segments: cache.SEGMENTS,
    },
    redactLogs: auth.REDACT_LOGS,
  };
}

export { API_GATEWAY, SDK, CACHE, AUTH, resolveConfig, normalizeGatewayUrl };
export type { Config };
