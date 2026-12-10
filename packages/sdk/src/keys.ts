// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/keys.ts
// Responsibility:   moduł definiuje grupy zmiennych konfiguracji sektora SDK (SDK, REQUEST, ACCESS), udostępnia jeden typowany odczyt wszystkich ustawień potoku API oraz tłumaczy alias modelu klienta na nazwę modelu po stronie interfejsu danaco-code. Adres interfejsu i poświadczenia użytkownika Danaco nie należą do tego modułu: adres wyznacza moduł api/endpoint, a poświadczenia moduł auth/user-credential.
// Dependencies:     procedury i typy modułu konfiguracji oraz stałe tożsamości z kontraktu uwierzytelnienia.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup, resolveConfig } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { IDENTITY_AGENT_SDK, IDENTITY_CLI, IDENTITY_CLI_IN_SDK } from "./auth-contract.ts";

/** Ta grupa rozszerza grupę SDK o flagi beta, limity czasu, nagłówki własne i monitor strumienia. */
const SDK_WIRE = defineGroup("SDK", {
  API_BETAS: { kind: "list", fallback: [] },
  // Ta lista zawiera flagi beta toru subskrypcyjnego, a przełącznik poniżej steruje bramką tożsamości; wybór toru leży poza tym plikiem.
  SUBSCRIPTION_BETAS: { kind: "list", fallback: ["oauth-2025-04-20"] },
  IDENTITY_GATE_ENABLED: { kind: "boolean", fallback: true },
  IDENTITY_LITERAL: { kind: "string", fallback: "agent-sdk" },
  PACKAGE_VERSION: { kind: "string", fallback: "1.1.0" },
  REQUEST_TIMEOUT_SECONDS: { kind: "number", fallback: 600 },
  TIMEOUT_MIN_SECONDS: { kind: "number", fallback: 10 },
  WIRE_HEADER_ORDER_LOCKED: { kind: "boolean", fallback: true },
  CUSTOM_HEADERS: { kind: "optional" },
  LOG_LEVEL: { kind: "optional" },
  NONSTREAMING_TOKENS_PER_HOUR: { kind: "number", fallback: 128000 },
  STREAM_IDLE_TIMEOUT_SECONDS: { kind: "optional" },
  STREAM_IDLE_FLOOR_SECONDS: { kind: "number", fallback: 300 },
  STREAM_IDLE_DEFAULT_SECONDS: { kind: "number", fallback: 180 },
  STREAM_IDLE_MAX_SECONDS: { kind: "number", fallback: 1800 },
  STREAM_FIRST_BYTE_TIMEOUT_SECONDS: { kind: "optional" },
  BYTE_MONITOR_ENABLED: { kind: "boolean", fallback: true },
  STALL_WARNING_STEPS_SECONDS: { kind: "list", fallback: ["15", "30", "60", "120"] },
});

/** Ta grupa zawiera agenta żądań wysyłanego w nagłówku user-agent. */
const REQUEST = defineGroup("REQUEST", {
  AGENT: { kind: "string", fallback: "Danaco Code/1.1.0" },
});

/**
 * Grupa ACCESS: klucz dostępu konta Danaco, którym Code CLI uwierzytelnia się wobec interfejsu
 * danaco-code. Zmienna DANACO_CODE_CLI_ACCESS_KEY przenosi klucz, a zmienna DANACO_CODE_CLI_ACCESS_KEY_FILE wskazuje
 * plik z kluczem.
 */
const ACCESS_KEY = defineGroup("ACCESS", {
  KEY: { kind: "optional" },
  KEY_FILE: { kind: "optional" },
});

/** Stała zawiera przedrostek nazwy modelu po stronie klienta, który interfejs danaco-code zamienia na nazwę własną. */
const MODEL_ALIAS_CLIENT_PREFIX = "danaco-";

/** Stała zawiera przedrostek nazwy modelu po stronie dostawcy, na który zamienia się przedrostek klienta przy połączeniu wprost. */
const MODEL_ALIAS_UPSTREAM_PREFIX = "claude-";

/**
 * Ten opis zawiera wszystkie ustawienia sektora po odczycie: potok API, ponowienia, limity czasu, monitor i alias
 * modeli. Wartości opcjonalne są `undefined`, gdy nieustawione.
 */
interface SectorKeys {
  apiVersion: string;
  apiBetas: string[];
  subscriptionBetas: string[];
  identityGateEnabled: boolean;
  identityLiteral: string;
  packageVersion: string;
  requestTimeoutSeconds: number;
  timeoutMinSeconds: number;
  headerOrderLocked: boolean;
  customHeaders: string | undefined;
  logLevel: string | undefined;
  nonstreamingTokensPerHour: number;
  streamIdleTimeoutSeconds: string | undefined;
  streamIdleFloorSeconds: number;
  streamIdleDefaultSeconds: number;
  streamIdleMaxSeconds: number;
  streamFirstByteTimeoutSeconds: string | undefined;
  byteMonitorEnabled: boolean;
  stallWarningStepsSeconds: number[];
  requestAgent: string;
  maxRetries: number;
  streamRetries: number;
  backoffBaseSeconds: number;
  backoffCapSeconds: number;
  jitterMin: number;
  jitterMax: number;
  modelAliasClientPrefix: string;
  modelAliasUpstreamPrefix: string;
  redactLogs: boolean;
}

/** Literał dla nazwy z konfiguracji; nieznana nazwa daje literał domyślny. */
function identityLiteralFor(name: string): string {
  const literals = new Map<string, string>([
    ["cli", IDENTITY_CLI],
    ["agent-sdk", IDENTITY_AGENT_SDK],
    ["cli-in-sdk", IDENTITY_CLI_IN_SDK],
  ]);
  return literals.get(name.trim().toLowerCase()) ?? IDENTITY_AGENT_SDK;
}

/**
 * Odczytuje ustawienia z przekazanego środowiska (zawsze wstrzykiwanego) przez wspólny
 * mechanizm grup; wartości nieustawione dostają wartości domyślne grup.
 */
function readSectorKeys(env: EnvSource): SectorKeys {
  const config = resolveConfig(env);
  const wire = readGroup(SDK_WIRE, env);
  const request = readGroup(REQUEST, env);
  return {
    apiVersion: config.apiVersion,
    apiBetas: wire.API_BETAS,
    subscriptionBetas: wire.SUBSCRIPTION_BETAS,
    identityGateEnabled: wire.IDENTITY_GATE_ENABLED,
    identityLiteral: identityLiteralFor(wire.IDENTITY_LITERAL),
    packageVersion: wire.PACKAGE_VERSION,
    requestTimeoutSeconds: wire.REQUEST_TIMEOUT_SECONDS,
    timeoutMinSeconds: wire.TIMEOUT_MIN_SECONDS,
    headerOrderLocked: wire.WIRE_HEADER_ORDER_LOCKED,
    customHeaders: wire.CUSTOM_HEADERS,
    logLevel: wire.LOG_LEVEL,
    nonstreamingTokensPerHour: wire.NONSTREAMING_TOKENS_PER_HOUR,
    streamIdleTimeoutSeconds: wire.STREAM_IDLE_TIMEOUT_SECONDS,
    streamIdleFloorSeconds: wire.STREAM_IDLE_FLOOR_SECONDS,
    streamIdleDefaultSeconds: wire.STREAM_IDLE_DEFAULT_SECONDS,
    streamIdleMaxSeconds: wire.STREAM_IDLE_MAX_SECONDS,
    streamFirstByteTimeoutSeconds: wire.STREAM_FIRST_BYTE_TIMEOUT_SECONDS,
    byteMonitorEnabled: wire.BYTE_MONITOR_ENABLED,
    stallWarningStepsSeconds: wire.STALL_WARNING_STEPS_SECONDS.map(Number).filter((value) => Number.isFinite(value) && value > 0),
    requestAgent: request.AGENT,
    maxRetries: config.retry.maxRetries,
    streamRetries: config.retry.streamRetries,
    backoffBaseSeconds: config.retry.backoffBaseSeconds,
    backoffCapSeconds: config.retry.backoffCapSeconds,
    jitterMin: config.retry.jitterMin,
    jitterMax: config.retry.jitterMax,
    modelAliasClientPrefix: MODEL_ALIAS_CLIENT_PREFIX,
    modelAliasUpstreamPrefix: MODEL_ALIAS_UPSTREAM_PREFIX,
    redactLogs: config.redactLogs,
  };
}

/**
 * Zamienia przedrostek klienta w nazwie modelu na przedrostek dostawcy; nazwa bez przedrostka
 * klienta wraca bez zmian.
 */
function upstreamModel(model: string, keys: Pick<SectorKeys, "modelAliasClientPrefix" | "modelAliasUpstreamPrefix">): string {
  return model.startsWith(keys.modelAliasClientPrefix)
    ? keys.modelAliasUpstreamPrefix + model.slice(keys.modelAliasClientPrefix.length)
    : model;
}

/**
 * Zamienia przedrostek dostawcy w nazwie modelu na przedrostek klienta. Odpowiedź API przy połączeniu wprost niesie
 * nazwę dostawcy; po tej zamianie interfejs, dziennik i strumień zdarzeń widzą wyłącznie alias klienta. Nazwa bez
 * przedrostka dostawcy wraca bez zmian.
 */
function clientModel(model: string): string {
  return model.startsWith(MODEL_ALIAS_UPSTREAM_PREFIX) ? MODEL_ALIAS_CLIENT_PREFIX + model.slice(MODEL_ALIAS_UPSTREAM_PREFIX.length) : model;
}

export type { SectorKeys };
export { SDK_WIRE, REQUEST, ACCESS_KEY, MODEL_ALIAS_CLIENT_PREFIX, MODEL_ALIAS_UPSTREAM_PREFIX, readSectorKeys, identityLiteralFor, upstreamModel, clientModel };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
