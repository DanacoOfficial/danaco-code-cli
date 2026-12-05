// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/telemetry/resource.ts
// Responsibility:   moduł buduje zasób telemetrii w konwencji OpenTelemetry, opisujący usługę jej nazwą i wersją, identyfikatorem instancji oraz atrybutami dodatkowymi. Identyfikator instancji jest wyprowadzany ze wstrzykiwanego źródła losowości, co umożliwia deterministyczne testy.
// Dependencies:     typ konfiguracji telemetrii z modułu konfiguracji oraz procedura generacji bajtów losowych i konwersji na postać szesnastkową z modułu prymitywów trace.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { TelemetryConfig } from "./keys.ts";
import { defaultRandomBytes, toHex } from "./trace.ts";
import type { RandomBytes } from "./trace.ts";

/**
 * To zasób telemetrii. Pole `attributes` zawiera niemodyfikowalną mapę atrybutów opisujących usługę
 * oraz środowisko wykonawcze w konwencji OpenTelemetry.
 */
interface Resource {
  readonly attributes: Readonly<Record<string, string>>;
}

/**
 * To zależności procedury budującej zasób.
 *
 * Pole `instanceId` pozwala narzucić jawny identyfikator instancji; jego pominięcie powoduje
 * wygenerowanie identyfikatora ze źródła losowości. Pole `random` pozwala wstrzyknąć własne źródło
 * bajtów losowych, co jest wykorzystywane w testach.
 */
interface ResourceDeps {
  readonly instanceId?: string;
  readonly random?: RandomBytes;
}

/** To klucz atrybutu nazwy usługi w konwencji OpenTelemetry. */
const SERVICE_NAME = "service.name";

/** To klucz atrybutu wersji usługi w konwencji OpenTelemetry. */
const SERVICE_VERSION = "service.version";

/** To klucz atrybutu identyfikatora instancji usługi w konwencji OpenTelemetry. */
const SERVICE_INSTANCE_ID = "service.instance.id";

/** To klucz atrybutu nazwy zestawu narzędzi telemetrii w konwencji OpenTelemetry. */
const SDK_NAME = "telemetry.sdk.name";

/** To klucz atrybutu języka implementacji zestawu narzędzi telemetrii w konwencji OpenTelemetry. */
const SDK_LANGUAGE = "telemetry.sdk.language";

/** To nazwa własna zestawu narzędzi telemetrii zapisywana w zasobie. */
const SDK_VALUE = "danaco-code-telemetry";

/** To liczba bajtów losowych wykorzystywanych do wygenerowania identyfikatora instancji. */
const INSTANCE_ID_BYTES = 16;

/**
 * Buduje zasób telemetrii na podstawie konfiguracji oraz zależności.
 *
 * Wersja usługi jest dodawana wyłącznie wtedy, gdy konfiguracja ją podaje. Atrybuty dodatkowe z
 * konfiguracji są nakładane na końcu i mogą nadpisać wartości wyznaczone wcześniej.
 *
 * @param config Konfiguracja telemetrii dostarczająca nazwę i wersję usługi oraz atrybuty dodatkowe.
 * @param deps Zależności pozwalające narzucić identyfikator instancji oraz źródło losowości.
 * @returns Zasób telemetrii z kompletem atrybutów opisujących usługę.
 */
function buildResource(config: TelemetryConfig, deps: ResourceDeps = {}): Resource {
  const random = deps.random ?? defaultRandomBytes;
  const attributes: Record<string, string> = {
    [SERVICE_NAME]: config.serviceName,
    [SERVICE_INSTANCE_ID]: deps.instanceId ?? toHex(random(INSTANCE_ID_BYTES)),
    [SDK_NAME]: SDK_VALUE,
    [SDK_LANGUAGE]: "typescript",
  };
  if (config.serviceVersion !== "") attributes[SERVICE_VERSION] = config.serviceVersion;
  for (const [key, value] of Object.entries(config.resourceAttrs)) attributes[key] = value;
  return { attributes };
}

export { buildResource, SERVICE_NAME, SERVICE_VERSION, SERVICE_INSTANCE_ID, SDK_NAME, SDK_LANGUAGE };
export type { Resource, ResourceDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
