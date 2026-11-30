// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/config.
// Odpowiedzialność: Konfiguracja bazowa: grupy zmiennych potrzebne każdemu sektorowi, złożone w jeden obiekt.
// Zależności: moduły group, env, shared/index.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { defineGroup, readGroup } from "./group.ts";
import type { EnvSource } from "./env.ts";

/** Stała dotyczy: grupa zmiennych klienta SDK: wersja interfejsu, liczba ponowień i pokrewne ustawienia. */
const SDK = defineGroup("SDK", {
  API_VERSION: { kind: "string", fallback: "2023-06-01" },
  MAX_RETRIES: { kind: "number", fallback: 2 },
  STREAM_RETRIES: { kind: "number", fallback: 0 },
  RETRY_BACKOFF_BASE_SECONDS: { kind: "number", fallback: 0.5 },
  RETRY_BACKOFF_CAP_SECONDS: { kind: "number", fallback: 8 },
  RETRY_JITTER_MIN: { kind: "number", fallback: 0.75 },
  RETRY_JITTER_MAX: { kind: "number", fallback: 1 },
});

/** Stała dotyczy: grupa zmiennych pamięci podręcznej żądań: liczba punktów podziału i czasy ważności. */
const CACHE = defineGroup("CACHE", {
  MAX_BREAKPOINTS: { kind: "number", fallback: 4 },
  TTL_SHORT: { kind: "string", fallback: "5m" },
  TTL_LONG: { kind: "string", fallback: "1h" },
  SEGMENTS: { kind: "list", fallback: ["T0", "T1", "T2"] },
});

/** Stała dotyczy: grupa zmiennych uwierzytelniania, w tym maskowanie danych poufnych w dziennikach. */
const AUTH = defineGroup("AUTH", {
  REDACT_LOGS: { kind: "boolean", fallback: true },
});

/**
 * Typ dotyczy: rozwiązana konfiguracja produktu zebrana z grup zmiennych SDK, pamięci podręcznej i
 * uwierzytelniania.
 */
interface Config {
  apiVersion: string;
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

/**
 * Odczytuje grupy zmiennych ze środowiska i zwraca rozwiązaną konfigurację z wartościami
 * domyślnymi.
 */
function resolveConfig(env: EnvSource = process.env): Config {
  const sdk = readGroup(SDK, env);
  const cache = readGroup(CACHE, env);
  const auth = readGroup(AUTH, env);
  return {
    apiVersion: sdk.API_VERSION,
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

export { SDK, CACHE, AUTH, resolveConfig };
export type { Config };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
