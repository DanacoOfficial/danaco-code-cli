// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/provisioning/source.ts
// Responsibility:   rozwiązuje konfigurowalne źródło HTTPS komponentów i parametry pobierania z grupy zmiennych DANACO_PROVISIONING_*, wyznacza katalog składu per-OS oraz buduje adresy artefaktów z wymuszeniem szyfrowanego transportu. Wszystkie wartości pochodzą z konfiguracji z neutralnymi domyślnymi, bez stałych środowiska.
// Dependencies:     config/group, config/platform, crypto/index, provisioning/errors, provisioning/manifest.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { join } from "node:path";
import { defineGroup, readGroup } from "@danaco-code-cli/config/group.ts";
import { dataHome } from "@danaco-code-cli/config/platform.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { normalizeDigest, normalizePolicy } from "@danaco-code-cli/crypto/index.ts";
import type { DigestAlgorithm, VerifyPolicy } from "@danaco-code-cli/crypto/index.ts";
import { InsecureSourceError, ProvisioningError } from "./errors.ts";
import { componentFileName } from "./manifest.ts";
import type { RequiredComponent } from "./manifest.ts";

/**
 * Grupa zmiennych źródła zaopatrzenia: adres bazowy oraz wskazanie manifestu przez adres, plik
 * albo treść.
 */
const PROVISIONING = defineGroup("PROVISIONING", {
  BASE_URL: { kind: "optional" },
  MANIFEST_URL: { kind: "optional" },
  MANIFEST_PATH: { kind: "optional" },
  MANIFEST_INLINE: { kind: "optional" },
  STORE_DIR: { kind: "optional" },
  STORE_SUBDIR: { kind: "string", fallback: "components" },
  CONCURRENCY: { kind: "number", fallback: 4 },
  MAX_RETRIES: { kind: "number", fallback: 3 },
  RETRY_BASE_MS: { kind: "number", fallback: 500 },
  TIMEOUT_MS: { kind: "number", fallback: 60000 },
  DIGEST: { kind: "string", fallback: "sha256" },
  VERIFY_POLICY: { kind: "string", fallback: "off" },
  ALLOW_INSECURE: { kind: "boolean", fallback: false },
});

/**
 * Rozwiązana konfiguracja sektora provisioningu. Pola opcjonalne pozostają nieokreślone, gdy
 * operator nie dostarczył wartości, a pola liczbowe są ograniczone do zakresów bezpiecznych.
 */
interface ProvisioningConfig {
  readonly baseUrl: string | undefined;
  readonly manifestUrl: string | undefined;
  readonly manifestPath: string | undefined;
  readonly manifestInline: string | undefined;
  readonly storeDir: string;
  readonly concurrency: number;
  readonly maxRetries: number;
  readonly retryBaseMs: number;
  readonly timeoutMs: number;
  readonly digest: DigestAlgorithm;
  readonly verifyPolicy: VerifyPolicy;
  readonly allowInsecure: boolean;
}

function positiveInteger(value: number, fallback: number, minimum: number): number {
  if (!Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  return truncated >= minimum ? truncated : fallback;
}

function resolveStoreDir(storeDir: string | undefined, subdir: string, env: EnvSource): string {
  if (storeDir !== undefined) return storeDir;
  return join(dataHome({ env }), subdir);
}

/**
 * Rozwiązuje konfigurację sektora provisioningu na podstawie zmiennych DANACO_PROVISIONING_*.
 *
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Konfiguracja z neutralnymi domyślnymi i katalogiem składu właściwym dla systemu.
 */
function resolveProvisioningConfig(env: EnvSource = processEnvironment()): ProvisioningConfig {
  const raw = readGroup(PROVISIONING, env);
  return {
    baseUrl: raw.BASE_URL,
    manifestUrl: raw.MANIFEST_URL,
    manifestPath: raw.MANIFEST_PATH,
    manifestInline: raw.MANIFEST_INLINE,
    storeDir: resolveStoreDir(raw.STORE_DIR, raw.STORE_SUBDIR, env),
    concurrency: positiveInteger(raw.CONCURRENCY, 4, 1),
    maxRetries: positiveInteger(raw.MAX_RETRIES, 3, 0),
    retryBaseMs: positiveInteger(raw.RETRY_BASE_MS, 500, 0),
    timeoutMs: positiveInteger(raw.TIMEOUT_MS, 60000, 1),
    digest: normalizeDigest(raw.DIGEST),
    verifyPolicy: normalizePolicy(raw.VERIFY_POLICY),
    allowInsecure: raw.ALLOW_INSECURE,
  };
}

/**
 * Sprawdza, że adres źródłowy używa szyfrowanego transportu, o ile operator nie dopuścił jawnie
 * połączenia nieszyfrowanego zmienną DANACO_CODE_CLI_PROVISIONING_ALLOW_INSECURE.
 *
 * @param url Adres artefaktu lub manifestu podlegający kontroli.
 * @param allowInsecure Flaga dopuszczenia transportu bez szyfrowania.
 * @throws {@link InsecureSourceError} Gdy schemat adresu nie jest HTTPS, a transport nieszyfrowany
 *   nie został dopuszczony.
 * @throws {@link ProvisioningError} Gdy adres jest składniowo nieprawidłowy.
 */
function assertSecureUrl(url: string, allowInsecure: boolean): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new ProvisioningError("ERR_PROVISIONING_INVALID_URL", `adres źródłowy jest nieprawidłowy: ${url}`, { cause });
  }
  if (parsed.protocol === "https:") return;
  if (allowInsecure && parsed.protocol === "http:") return;
  throw new InsecureSourceError(url);
}

/**
 * Buduje bezwzględny adres artefaktu komponentu na bazie konfigurowalnego korzenia źródła.
 *
 * @param config Rozwiązana konfiguracja sektora provisioningu.
 * @param component Opis komponentu, dla którego budowany jest adres.
 * @returns Bezwzględny adres HTTPS artefaktu komponentu.
 * @throws {@link ProvisioningError} Gdy nie skonfigurowano korzenia źródła komponentów.
 * @throws {@link InsecureSourceError} Gdy wynikowy adres nie spełnia wymogu szyfrowanego transportu.
 */
function componentUrl(config: ProvisioningConfig, component: RequiredComponent): string {
  if (config.baseUrl === undefined) {
    throw new ProvisioningError("ERR_PROVISIONING_NO_SOURCE", "brak skonfigurowanego źródła HTTPS komponentów");
  }
  const base = config.baseUrl.endsWith("/") ? config.baseUrl : `${config.baseUrl}/`;
  const relative = `${encodeURIComponent(component.id)}/${encodeURIComponent(component.version)}/${componentFileName(component)}`;
  const url = base + relative;
  assertSecureUrl(url, config.allowInsecure);
  return url;
}

export { PROVISIONING, resolveProvisioningConfig, assertSecureUrl, componentUrl };
export type { ProvisioningConfig };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
