// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: engine/provisioning-step (warstwa pętli agenta Code CLI).
// Odpowiedzialność: moduł wpina sektor provisioningu w start sesji Code CLI. Gdy skonfigurowano
//   źródło manifestu komponentów zmiennymi DANACO_PROVISIONING_*, moduł odczytuje manifest i
//   wywołuje obowiązkowe dociągnięcie wymaganych komponentów; gdy źródła nie skonfigurowano,
//   start przebiega bez żadnego skutku ubocznego i bez blokady.
// Zależności: sektor provisioningu (konfiguracja, manifest, pobieranie, instalator) oraz typ
//   źródła zmiennych środowiskowych z sektora config.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFile } from "node:fs/promises";
import type { EnvSource } from "../config/index.ts";
import { assertSecureUrl, downloadBytes, ensureProvisioned, loadManifest, resolveProvisioningConfig } from "../provisioning/index.ts";
import type { DownloadDeps, InstallOptions, InstallReport, ManifestSourceDeps, ProvisioningConfig } from "../provisioning/index.ts";

/**
 * Zależności kroku provisioningu. Pole `manifest` zastępuje odczyt manifestu z pliku i z zasobu
 * sieciowego, pole `download` zastępuje transport pobierania komponentów, a pole `ensure` zastępuje
 * procedurę obowiązkowego dociągnięcia komponentów. Pominięte pola oznaczają zależności produkcyjne.
 */
interface ProvisioningStepDeps {
  readonly manifest?: ManifestSourceDeps;
  readonly download?: DownloadDeps;
  readonly ensure?: (options: InstallOptions) => Promise<InstallReport>;
}

/**
 * Rozstrzyga, czy skonfigurowano źródło manifestu komponentów: treść wbudowaną, plik lokalny albo
 * adres zasobu sieciowego.
 *
 * @param config Rozstrzygnięta konfiguracja sektora provisioningu.
 * @returns Prawda, gdy wskazano co najmniej jedno źródło manifestu.
 */
function provisioningConfigured(config: ProvisioningConfig): boolean {
  return config.manifestInline !== undefined || config.manifestPath !== undefined || config.manifestUrl !== undefined;
}

/**
 * Buduje domyślne zależności odczytu manifestu: odczyt pliku lokalnego oraz pobranie treści spod
 * adresu z wymuszeniem szyfrowanego transportu.
 *
 * @param config Rozstrzygnięta konfiguracja sektora provisioningu.
 * @param download Zależności transportu pobierania.
 * @returns Zależności odczytu manifestu.
 */
function defaultManifestSource(config: ProvisioningConfig, download: DownloadDeps | undefined): ManifestSourceDeps {
  return {
    readFile: (path) => readFile(path, "utf8"),
    async fetchText(url) {
      assertSecureUrl(url, config.allowInsecure);
      return new TextDecoder().decode(await downloadBytes(url, config, download));
    },
  };
}

/**
 * Wykonuje krok provisioningu przy starcie sesji. Gdy źródło manifestu jest skonfigurowane,
 * odczytuje manifest i dociąga wszystkie brakujące komponenty; gdy nie jest skonfigurowane,
 * zwraca natychmiast, bez odczytu plików i bez dostępu do sieci.
 *
 * @param env Źródło zmiennych środowiskowych sesji.
 * @param deps Opcjonalne zależności zastępujące zależności produkcyjne.
 * @returns Raport kroku instalacji albo wartość `undefined`, gdy provisioning nie jest skonfigurowany.
 * @throws ManifestError Gdy źródło manifestu jest nieprawidłowe lub niedostępne.
 * @throws ProvisioningError Gdy którykolwiek z obowiązkowych komponentów nie został dostarczony.
 */
async function runProvisioning(env: EnvSource, deps: ProvisioningStepDeps = {}): Promise<InstallReport | undefined> {
  const config = resolveProvisioningConfig(env);
  if (!provisioningConfigured(config)) return undefined;
  const manifest = await loadManifest(config, deps.manifest ?? defaultManifestSource(config, deps.download));
  const options: InstallOptions = { manifest, config, env, ...(deps.download !== undefined ? { download: deps.download } : {}) };
  return (deps.ensure ?? ensureProvisioned)(options);
}

export { runProvisioning, provisioningConfigured };
export type { ProvisioningStepDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
