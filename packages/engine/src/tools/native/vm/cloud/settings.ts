// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/settings.ts
// Responsibility:   Moduł settings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/settings — konfiguracja pul chmurowych.
 *
 * Odpowiedzialność: moduł definiuje grupę ustawień wspólnych pul chmurowych oraz ustawień pojedynczej
 * puli, wyprowadza przedrostek zmiennych środowiskowych puli i odczytuje komplet ustawień chmurowych
 * łączący wartości wspólne z wartościami puli.
 *
 * Zależności: moduł korzysta z typu źródła środowiska z rdzenia, z przedrostka i funkcji odczytu gałęzi
 * konfiguracji oraz z typu identyfikatora puli.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "../../core/index.ts";
import { CLOUD_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import type { Pool } from "../names.ts";

/**
 * Ustawienia wspólne pul chmurowych odczytywane z gałęzi zmiennych `DANACO_VM_CLOUD_<NAZWA>`. Każde pole
 * deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const CLOUD = {
  TOKEN_FILE: "",
  TLS_CA_FILE: "",
  CLIENT_NAME: "danaco-code",
  CLIENT_VERSION: "1.1.0",
  CONNECT_TIMEOUT_S: 15,
  AUTH_TIMEOUT_S: 15,
  CONNECT_RETRIES: 2,
  CONNECT_RETRY_DELAY_MS: 1000,
  HEADER_MAX_BYTES: 1048576,
  FRAME_MAX_BYTES: 16777216,
  UPLOAD_MAX_MB: 2048,
  PROJECT_MAX_MB: 2048,
  DOWNLOAD_MAX_MB: 4096,
  RENDER_DOWNLOAD_MAX_MB: 32768,
  IMAGE_MAX_MB: 64,
  ARCHIVE_MAX_FILES: 200000,
  LOGCAT_LINES: 500,
  SWIPE_MS: 300,
  SHEET_WAIT_S: 30,
  SHEET_FILE_WAIT_S: 90,
  SHEET_STATE_WAIT_S: 0,
  RENDER_FRAMES_LISTED: 3,
  POOLS_CACHE_S: 300,
  PROJECT_TRANSFER: "auto",
  FAILURE_CODE: 1,
  BILLING_FILE: "cloud-billing.jsonl",
} as const;

/**
 * Ustawienia pojedynczej puli chmurowej odczytywane z gałęzi `DANACO_VM_CLOUD_<PULA>_<NAZWA>`. Puste wartości
 * pliku tokenu oraz pliku certyfikatów przejmują wartości wspólne.
 */
const ENVIRONMENT = {
  ENDPOINT: "",
  TOKEN_FILE: "",
  TLS_CA_FILE: "",
  TLS_SERVER_NAME: "",
} as const;

/** Komplet ustawień wspólnych pul chmurowych po odczytaniu wartości z gałęzi konfiguracji. */
type CloudCommon = Branch<typeof CLOUD>;

/**
 * Komplet ustawień odczytanych dla pojedynczej puli chmurowej, łączący wartości wspólne z wartościami puli:
 * ustawienia wspólne, identyfikator puli, przedrostek zmiennych, adres usługi oraz ścieżki plików tokenu
 * i certyfikatów wraz z oczekiwaną nazwą serwera.
 */
interface CloudSettings {
  common: CloudCommon;
  environment: Pool;
  prefix: string;
  endpoint: string;
  tokenFile: string;
  caFile: string;
  serverName: string;
}

/**
 * Wyznacza przedrostek zmiennych środowiskowych pojedynczej puli chmurowej na podstawie jej identyfikatora.
 *
 * @param environment Identyfikator puli.
 * @returns Przedrostek zmiennych środowiskowych puli.
 */
function environmentPrefix(environment: Pool): string {
  return CLOUD_PREFIX + environment.toUpperCase().replaceAll("-", "_") + "_";
}

/**
 * Odczytuje komplet ustawień pojedynczej puli chmurowej, łącząc wartości wspólne z wartościami puli oraz
 * uzupełniając puste ścieżki plików tokenu i certyfikatów wartościami wspólnymi.
 *
 * @param env źródło zmiennych środowiskowych.
 * @param environment Identyfikator puli, której ustawienia są odczytywane.
 * @returns Komplet ustawień puli chmurowej.
 */
function readCloudSettings(env: EnvSource, environment: Pool): CloudSettings {
  const common = readBranch(env, CLOUD_PREFIX, CLOUD);
  const prefix = environmentPrefix(environment);
  const own = readBranch(env, prefix, ENVIRONMENT);
  return {
    common,
    environment,
    prefix,
    endpoint: own.ENDPOINT.trim(),
    tokenFile: own.TOKEN_FILE || common.TOKEN_FILE,
    caFile: own.TLS_CA_FILE || common.TLS_CA_FILE,
    serverName: own.TLS_SERVER_NAME,
  };
}

/**
 * Przelicza wartość wyrażoną w megabajtach na liczbę bajtów.
 *
 * @param value Wartość w megabajtach.
 * @returns Odpowiadająca liczba bajtów.
 */
function megabytes(value: number): number {
  return value * 1024 * 1024;
}

export { CLOUD, ENVIRONMENT, environmentPrefix, readCloudSettings, megabytes };
export type { CloudCommon, CloudSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
