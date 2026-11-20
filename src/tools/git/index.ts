// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// ============================================================================
// Moduł: tools/git
// Odpowiedzialność: Moduł stanowi publiczny punkt wejścia integracji narzędzi git z warstwą
//   kryptografii. Udostępnia weryfikację podpisów rewizji wobec skonfigurowanego magazynu
//   zaufania oraz podpisywanie rewizji sterowane konfiguracją DANACO_CRYPTO_*.
// Zależności: moduły signature-verification i commit-signing.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

export * from "./signature-verification.ts";
export * from "./commit-signing.ts";

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: tools/git.
// ----------------------------------------------------------------------------
