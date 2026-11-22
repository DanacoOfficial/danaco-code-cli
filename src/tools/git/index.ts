// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: tools/git
// Odpowiedzialność: Moduł stanowi publiczny punkt wejścia integracji narzędzi git z warstwą
//   kryptografii. Udostępnia weryfikację podpisów rewizji wobec skonfigurowanego magazynu
//   zaufania, weryfikację zbiorów rewizji i zakresów wraz z oceną polityki oraz podpisywanie
//   rewizji sterowane konfiguracją DANACO_CRYPTO_*.
// Zależności: moduły signature-verification, commit-signing i verify.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

export * from "./signature-verification.ts";
export * from "./commit-signing.ts";
export * from "./verify.ts";

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: tools/git.
// ----------------------------------------------------------------------------
