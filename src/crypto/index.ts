// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// ============================================================================
// Moduł: crypto
// Odpowiedzialność: Moduł stanowi publiczny punkt wejścia warstwy kryptografii.
//   Agreguje i ponownie eksportuje symbole modułów składowych: typy błędów,
//   wykonawcę poleceń, skróty, konfigurację, operacje Ed25519, magazyn zaufania,
//   adaptery OpenPGP oraz SSH, dyspozytor weryfikacji, weryfikację rewizji,
//   podpisywanie wydania i skład poświadczeń.
// Zależności: moduły składowe katalogu crypto wymienione w instrukcjach eksportu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================
//
// Moduł nie zawiera logiki wykonawczej; udostępnia wyłącznie zagregowany interfejs
// publiczny warstwy, aby komponenty zewnętrzne korzystały z jednego punktu importu.

export * from "./errors.ts";
export * from "./command.ts";
export * from "./hash.ts";
export * from "./settings.ts";
export * from "./ed25519.ts";
export * from "./trust-store.ts";
export * from "./openpgp.ts";
export * from "./ssh-signature.ts";
export * from "./verify.ts";
export * from "./commit-sign.ts";
export * from "./commit-verify.ts";
export * from "./release-sign.ts";
export * from "./keychain/index.ts";

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto.
// ----------------------------------------------------------------------------
