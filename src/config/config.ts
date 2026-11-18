// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł konfiguracji bazowej. Odpowiada za grupy zmiennych potrzebne każdemu sektorowi
// (brama, potok API, cache, logowanie) i złożenie ich w jeden obiekt konfiguracji.

import { defineGroup, readGroup } from "./group.ts";
import type { EnvSource } from "./env.ts";

// --- Grupy zmiennych: brama, potok API, cache, uwierzytelnianie ---
/** Brama API: adres i port, pod którymi silnik łączy się z lokalną bramą. */
const API_GATEWAY = defineGroup("API_GATEWAY", {
  ADDRESS: { kind: "string", fallback: "127.0.0.1" },
  PORT: { kind: "number", fallback: 18480 },
});

/**
 * Potok API: wersja interfejsu, liczba ponowień zwykłych i strumieniowych oraz parametry
 * opóźnienia między ponowieniami.
 */
const SDK = defineGroup("SDK", {
  API_VERSION: { kind: "string", fallback: "2023-06-01" },
  MAX_RETRIES: { kind: "number", fallback: 2 },
  STREAM_RETRIES: { kind: "number", fallback: 0 },
  RETRY_BACKOFF_BASE_SECONDS: { kind: "number", fallback: 0.5 },
  RETRY_BACKOFF_CAP_SECONDS: { kind: "number", fallback: 8 },
  RETRY_JITTER_MIN: { kind: "number", fallback: 0.75 },
  RETRY_JITTER_MAX: { kind: "number", fallback: 1 },
});

/**
 * Cache promptu: największa liczba znaczników, krótki i długi czas życia wpisu oraz nazwy
 * segmentów.
 */
const CACHE = defineGroup("CACHE", {
  MAX_BREAKPOINTS: { kind: "number", fallback: 4 },
  TTL_SHORT: { kind: "string", fallback: "5m" },
  TTL_LONG: { kind: "string", fallback: "1h" },
  SEGMENTS: { kind: "list", fallback: ["T0", "T1", "T2"] },
});

/** Uwierzytelnianie: maskowanie tokenu w dziennikach. */
const AUTH = defineGroup("AUTH", {
  REDACT_LOGS: { kind: "boolean", fallback: true },
});

// --- Kształt złożonej konfiguracji ---
/** Konfiguracja bazowa złożona z grup, w kształcie wygodnym dla kodu sektorów. */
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

// --- Złożenie konfiguracji z podanego środowiska ---
/**
 * Czyta grupy z podanego środowiska i składa konfigurację; adres URL bramy powstaje z jej adresu i
 * portu.
 */
function resolveConfig(env: EnvSource = process.env): Config {
  const gateway = readGroup(API_GATEWAY, env);
  const sdk = readGroup(SDK, env);
  const cache = readGroup(CACHE, env);
  const auth = readGroup(AUTH, env);
  return {
    apiVersion: sdk.API_VERSION,
    gateway: { address: gateway.ADDRESS, port: gateway.PORT, url: "http://" + gateway.ADDRESS + ":" + gateway.PORT },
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

export { API_GATEWAY, SDK, CACHE, AUTH, resolveConfig };
export type { Config };
