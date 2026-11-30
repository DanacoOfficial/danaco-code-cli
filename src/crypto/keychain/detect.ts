// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/keychain/detect
// Odpowiedzialność: Moduł rozstrzyga, który backend składu poświadczeń ma zostać
//   użyty. Wartość "auto" jest odwzorowywana na backend natywny właściwy dla platformy,
//   a platforma nierozpoznana degraduje wybór do backendu plikowego.
// Zależności: typ nazwy backendu z modułu konfiguracji warstwy kryptografii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import type { KeychainBackendName } from "../settings.ts";

/** Nazwa konkretnego backendu składu poświadczeń, czyli nazwa z wyłączeniem wartości "auto". */
type ResolvedBackend = Exclude<KeychainBackendName, "auto">;

/**
 * Rozstrzyga nazwę konkretnego backendu składu poświadczeń. Wartość inna niż "auto"
 * jest zwracana bez zmiany; wartość "auto" jest odwzorowywana na backend natywny danej
 * platformy, a platforma nierozpoznana degraduje wybór do backendu plikowego.
 *
 * @param requested Żądana nazwa backendu, w tym wartość "auto".
 * @param platform Identyfikator platformy środowiska uruchomieniowego.
 * @returns Nazwa konkretnego backendu do użycia.
 */
function resolveKeychainBackend(requested: KeychainBackendName, platform: NodeJS.Platform): ResolvedBackend {
  if (requested !== "auto") return requested;
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  if (platform === "linux") return "libsecret";
  return "file";
}

export { resolveKeychainBackend };
export type { ResolvedBackend };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/keychain/detect.
// ----------------------------------------------------------------------------
