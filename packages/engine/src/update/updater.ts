// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/update/updater.ts
// Responsibility:   realizuje samoaktualizację pliku wykonywalnego Code CLI: pobiera i weryfikuje manifest wydania, porównuje wersje, pobiera artefakt do katalogu tymczasowego, weryfikuje sumę SHA-256 i podpis manifestu przez sektor kryptografii, a następnie podmienia plik wykonywalny z kopią zapasową i wycofaniem po niepowodzeniu.
// Dependencies:     config/env, crypto/index, update/download, update/errors, update/manifest, update/replace, update/settings, update/version.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { loadTrustStore, resolveCryptoConfig } from "@danaco-code-cli/crypto/index.ts";
import type { CryptoConfig, TrustStore } from "@danaco-code-cli/crypto/index.ts";
import { defaultFetch, downloadArtifact, fetchManifestText, verifyArtifact } from "./download.ts";
import type { FetchLike } from "./download.ts";
import { UpdateError } from "./errors.ts";
import { parseManifest, verifyManifestSignature } from "./manifest.ts";
import type { ManifestArtifact, ReleaseManifest } from "./manifest.ts";
import { createVersionHealthCheck, replaceExecutable } from "./replace.ts";
import type { HealthCheck, ReplaceFs } from "./replace.ts";
import { assertSecureUrl, requireManifestUrl, resolveUpdateConfig, targetName } from "./settings.ts";
import { CURRENT_VERSION, compareVersions } from "./version.ts";

/** Opcje sprawdzania i instalowania aktualizacji; każda pozostawiona wartość wynika z konfiguracji. */
interface UpdateOptions {
  /** To źródło zmiennych środowiskowych; domyślnie środowisko procesu. */
  env?: EnvSource;
  /** To funkcja pobierania; domyślnie globalny `fetch`. */
  fetch?: FetchLike;
  /** To wersja bieżąca; domyślnie wersja wbudowana w produkt. */
  currentVersion?: string;
  /** To adres manifestu o pierwszeństwie nad konfiguracją. */
  manifestUrl?: string;
  /** Magazyn zaufanych kluczy; domyślnie budowany z konfiguracji kryptografii. */
  trustStore?: TrustStore;
  /** To konfiguracja kryptografii; domyślnie rozwiązywana ze środowiska. */
  cryptoConfig?: CryptoConfig;
  /** To nazwa celu w postaci `system-architektura`; domyślnie cel bieżącego procesu. */
  target?: string;
  /** To plik wykonywalny do podmiany; domyślnie plik bieżącego procesu. */
  targetPath?: string;
  /** To platforma wyznaczająca sposób podmiany; domyślnie platforma bieżącego procesu. */
  platform?: NodeJS.Platform;
  /** Dopuszcza instalację wersji identycznej lub starszej od bieżącej. */
  force?: boolean;
  /** Kontrola działania nowej wersji; wartość `null` wyłącza kontrolę domyślną. */
  healthCheck?: HealthCheck | null;
  /** To operacje systemu plików używane przy podmianie. */
  fs?: Partial<ReplaceFs>;
}

/** To wynik sprawdzenia dostępności aktualizacji wraz ze zweryfikowanym manifestem. */
interface UpdateCheck {
  currentVersion: string;
  latestVersion: string;
  /** Prawda, gdy wersja z manifestu jest nowsza od bieżącej. */
  available: boolean;
  channel: string;
  target: string;
  manifestUrl: string;
  /** Artefakt dla bieżącego celu; nieokreślony, gdy manifest nie obejmuje tego celu. */
  artifact: (ManifestArtifact & { url: string }) | undefined;
  notes: string | undefined;
  manifest: ReleaseManifest;
}

/** To wynik uruchomienia aktualizacji. */
interface UpdateResult {
  status: "up-to-date" | "updated";
  currentVersion: string;
  latestVersion: string;
  /** To podmieniony plik wykonywalny; określony tylko po instalacji. */
  targetPath: string | undefined;
  /** To kopia zapasowa poprzedniej wersji; określona tylko po instalacji. */
  backupPath: string | undefined;
}

async function resolveTrust(options: UpdateOptions, env: EnvSource): Promise<{ trustStore: TrustStore; config: CryptoConfig }> {
  const config = options.cryptoConfig ?? resolveCryptoConfig(env);
  const trustStore = options.trustStore ?? (await loadTrustStore(config));
  if (trustStore.size === 0) {
    throw new UpdateError(
      "ERR_UPDATE_NO_TRUSTED_KEY",
      "brak zaufanych kluczy wydawcy: skonfiguruj DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS albo DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR",
    );
  }
  return { trustStore, config };
}

/**
 * Sprawdza, czy opublikowano nowszą wersję Code CLI. Manifest jest pobierany z adresu jawnego,
 * z adresu wskazanego zmienną DANACO_CODE_CLI_UPDATE_URL albo z adresu wyprowadzonego z bramy API;
 * przed porównaniem wersji sprawdzany jest jego podpis Ed25519.
 *
 * @param options Opcje sprawdzenia; wartości nieustawione wynikają z konfiguracji.
 * @returns Obietnica rozwiązywana wynikiem sprawdzenia ze zweryfikowanym manifestem.
 * @throws {@link UpdateError} Gdy brak adresu manifestu, pobranie się nie powiedzie, manifest jest nieprawidłowy, brak zaufanego klucza albo podpis nie jest poprawny.
 */
async function checkForUpdate(options: UpdateOptions = {}): Promise<UpdateCheck> {
  const env = options.env ?? processEnvironment();
  const config = resolveUpdateConfig(env);
  const manifestUrl = assertSecureUrl(requireManifestUrl(config, options.manifestUrl), config.allowInsecure).toString();
  const text = await fetchManifestText(manifestUrl, options.fetch ?? defaultFetch, config.timeoutMs);
  const manifest = parseManifest(text);
  const { trustStore, config: cryptoConfig } = await resolveTrust(options, env);
  await verifyManifestSignature(manifest, { trustStore, config: cryptoConfig, pinnedKeyId: config.pinnedKeyId });

  const currentVersion = options.currentVersion ?? CURRENT_VERSION;
  const target = options.target ?? targetName();
  const entry = manifest.artifacts[target];
  let artifact: UpdateCheck["artifact"];
  if (entry !== undefined) {
    const url = assertSecureUrl(new URL(entry.url, manifestUrl).toString(), config.allowInsecure).toString();
    artifact = { ...entry, url };
  }
  return {
    currentVersion,
    latestVersion: manifest.version,
    available: compareVersions(manifest.version, currentVersion) > 0,
    channel: manifest.channel,
    target,
    manifestUrl,
    artifact,
    notes: manifest.notes,
    manifest,
  };
}

const INTERPRETERS = new Set(["bun", "node", "deno"]);

function resolveTargetPath(options: UpdateOptions): string {
  if (options.targetPath !== undefined) return options.targetPath;
  const name = basename(process.execPath).toLowerCase().replace(/\.exe$/, "");
  if (INTERPRETERS.has(name)) {
    throw new UpdateError(
      "ERR_UPDATE_NOT_STANDALONE",
      "bieżący proces jest interpreterem, a nie samodzielnym plikiem wykonywalnym Code CLI; aktualizacja jest dostępna wyłącznie dla zbudowanego pliku wykonywalnego",
    );
  }
  return process.execPath;
}

/**
 * Pobiera i instaluje nowszą wersję Code CLI. Artefakt jest pobierany do katalogu tymczasowego
 * położonego obok pliku wykonywalnego, weryfikowany (rozmiar i SHA-256), a następnie podmieniany
 * atomowo z kopią zapasową poprzedniej wersji w pliku o nazwie pliku wykonywalnego z dopiskiem
 * `.previous`. Niepowodzenie podmiany albo kontroli działania nowej wersji przywraca poprzednią
 * wersję. Katalog tymczasowy jest usuwany w każdym przypadku.
 *
 * @param options Opcje aktualizacji; wartości nieustawione wynikają z konfiguracji.
 * @returns Obietnica rozwiązywana wynikiem: `up-to-date`, gdy nie ma nowszej wersji, albo
 *   `updated` po udanej instalacji.
 * @throws {@link UpdateError} Gdy którykolwiek etap się nie powiedzie; błąd {@link ReplaceError}
 *   informuje, czy poprzednia wersja została przywrócona.
 */
async function runUpdate(options: UpdateOptions = {}): Promise<UpdateResult> {
  const targetPath = resolveTargetPath(options);
  const check = await checkForUpdate(options);
  if (!check.available && options.force !== true) {
    return {
      status: "up-to-date",
      currentVersion: check.currentVersion,
      latestVersion: check.latestVersion,
      targetPath: undefined,
      backupPath: undefined,
    };
  }
  if (check.artifact === undefined) {
    throw new UpdateError("ERR_UPDATE_NO_ARTIFACT", `manifest wydania ${check.latestVersion} nie zawiera artefaktu dla celu ${check.target}`);
  }

  const config = resolveUpdateConfig(options.env ?? processEnvironment());
  const maxBytes = check.artifact.size !== undefined ? Math.min(config.maxBytes, check.artifact.size) : config.maxBytes;
  const workDir = await mkdtemp(join(dirname(targetPath), ".danaco-update-"));
  try {
    const stagedPath = join(workDir, "artifact");
    const written = await downloadArtifact({
      url: check.artifact.url,
      destination: stagedPath,
      fetcher: options.fetch ?? defaultFetch,
      timeoutMs: config.timeoutMs,
      maxBytes,
    });
    await verifyArtifact(stagedPath, written, check.artifact);
    const healthCheck = options.healthCheck === null ? undefined : (options.healthCheck ?? createVersionHealthCheck(check.latestVersion));
    const { backupPath } = await replaceExecutable({
      stagedPath,
      targetPath,
      backupPath: `${targetPath}.previous`,
      ...(options.platform !== undefined ? { platform: options.platform } : {}),
      ...(options.fs !== undefined ? { fs: options.fs } : {}),
      healthCheck,
    });
    return { status: "updated", currentVersion: check.currentVersion, latestVersion: check.latestVersion, targetPath, backupPath };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export { checkForUpdate, runUpdate };
export type { UpdateOptions, UpdateCheck, UpdateResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
