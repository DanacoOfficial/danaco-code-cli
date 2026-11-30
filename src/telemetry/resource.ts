// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: telemetry/resource (sektor telemetrii Danaco Code).
// Odpowiedzialność: moduł buduje zasób telemetrii w konwencji OpenTelemetry, opisujący usługę jej
//   nazwą i wersją, identyfikatorem instancji oraz atrybutami dodatkowymi. Identyfikator instancji
//   jest wyprowadzany ze wstrzykiwanego źródła losowości, co umożliwia deterministyczne testy.
// Zależności: typ konfiguracji telemetrii z modułu konfiguracji oraz procedura generacji bajtów
//   losowych i konwersji na postać szesnastkową z modułu prymitywów trace.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { TelemetryConfig } from "./keys.ts";
import { defaultRandomBytes, toHex } from "./trace.ts";
import type { RandomBytes } from "./trace.ts";

/**
 * Zasób telemetrii. Pole `attributes` zawiera niemodyfikowalną mapę atrybutów opisujących usługę
 * oraz środowisko wykonawcze w konwencji OpenTelemetry.
 */
interface Resource {
  readonly attributes: Readonly<Record<string, string>>;
}

/**
 * Zależności procedury budującej zasób.
 *
 * Pole `instanceId` pozwala narzucić jawny identyfikator instancji; jego pominięcie powoduje
 * wygenerowanie identyfikatora ze źródła losowości. Pole `random` pozwala wstrzyknąć własne źródło
 * bajtów losowych, co jest wykorzystywane w testach.
 */
interface ResourceDeps {
  readonly instanceId?: string;
  readonly random?: RandomBytes;
}

/** Klucz atrybutu nazwy usługi w konwencji OpenTelemetry. */
const SERVICE_NAME = "service.name";

/** Klucz atrybutu wersji usługi w konwencji OpenTelemetry. */
const SERVICE_VERSION = "service.version";

/** Klucz atrybutu identyfikatora instancji usługi w konwencji OpenTelemetry. */
const SERVICE_INSTANCE_ID = "service.instance.id";

/** Klucz atrybutu nazwy zestawu narzędzi telemetrii w konwencji OpenTelemetry. */
const SDK_NAME = "telemetry.sdk.name";

/** Klucz atrybutu języka implementacji zestawu narzędzi telemetrii w konwencji OpenTelemetry. */
const SDK_LANGUAGE = "telemetry.sdk.language";

/** Nazwa własna zestawu narzędzi telemetrii zapisywana w zasobie. */
const SDK_VALUE = "danaco-code-telemetry";

/** Liczba bajtów losowych wykorzystywanych do wygenerowania identyfikatora instancji. */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
