// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain
// Odpowiedzialność: Moduł jest publicznym punktem wejścia składu poświadczeń. Na
//   podstawie konfiguracji i platformy dobiera właściwy backend i składa jego instancję,
//   a także ponownie eksportuje typy oraz implementacje backendów składu.
// Zależności: domyślny wykonawca poleceń, konfiguracja warstwy kryptografii, funkcja
//   doboru backendu oraz implementacje backendów plikowego, macOS, libsecret i Windows.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "../command.ts";
import type { CommandRunner } from "../command.ts";
import type { CryptoConfig } from "../settings.ts";
import { resolveKeychainBackend } from "./detect.ts";
import { EncryptedFileKeychain } from "./encrypted-file.ts";
import type { EncryptedFileOptions } from "./encrypted-file.ts";
import { FileKeychain } from "./file.ts";
import { LibsecretKeychain } from "./libsecret.ts";
import { MacosKeychain } from "./macos.ts";
import { WindowsKeychain } from "./windows.ts";
import type { Keychain } from "./types.ts";

/**
 * Zbiór zależności składu poświadczeń wstrzykiwanych przy jego budowie: nazwa platformy,
 * wykonawca poleceń oraz nazwa powłoki stosowanej przez backend Windows.
 */
interface KeychainDeps {
  platform?: NodeJS.Platform;
  runner?: CommandRunner;
  powershellBin?: string;
}

/**
 * Buduje instancję składu poświadczeń odpowiednią dla platformy i konfiguracji. Dobiera
 * backend natywny albo backend plikowy, a dla platformy Windows łączy szyfrowanie przez
 * backend systemowy z przechowywaniem szyfrogramu w backendzie plikowym.
 *
 * @param config Konfiguracja warstwy kryptografii z parametrami składu poświadczeń.
 * @param deps Zależności budowy; domyślnie platforma i wykonawca poleceń środowiska.
 * @returns Instancja składu poświadczeń zgodna z wybranym backendem.
 */
function createKeychain(config: CryptoConfig, deps: KeychainDeps = {}): Keychain {
  const platform = deps.platform ?? process.platform;
  const runner = deps.runner ?? spawnCommand;
  const backend = resolveKeychainBackend(config.keychainBackend, platform);
  if (backend === "macos") return new MacosKeychain(config.keychainService, runner);
  if (backend === "libsecret") return new LibsecretKeychain(config.keychainService, runner);
  if (backend === "windows") {
    const store = new FileKeychain(config.keychainFilePath);
    return new WindowsKeychain(store, deps.powershellBin !== undefined ? { runner, powershellBin: deps.powershellBin } : { runner });
  }
  return new FileKeychain(config.keychainFilePath);
}

export { createKeychain, resolveKeychainBackend, FileKeychain, EncryptedFileKeychain, MacosKeychain, LibsecretKeychain, WindowsKeychain };
export type { Keychain, KeychainDeps, EncryptedFileOptions };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain.
// ----------------------------------------------------------------------------
