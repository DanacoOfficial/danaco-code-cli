// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: native-module (moduły natywne warstwy mediów).
// Odpowiedzialność: moduł ładuje leniwie biblioteki natywne używane przez moduły mediów (rozpoznawanie
//   tekstu, odczyt PDF, dekodowanie, rozpoznawanie i synteza mowy) w chwili pierwszego użycia oraz
//   przekształca każde niepowodzenie ładowania w kontrolowany błąd narzędzia, który wskazuje sektor
//   provisioningu komponentów jako źródło brakującego elementu. Brak biblioteki nie przerywa
//   uruchomienia pliku wykonywalnego, ponieważ biblioteka nie jest ładowana przy starcie.
// Zależności: kontrakt narzędzi z sektora rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../../core/index.ts";

/** Kod błędu zgłaszanego, gdy biblioteka natywna nie jest dostępna w środowisku uruchomienia. */
const NATIVE_MODULE_MISSING = "native_module_missing";

/**
 * Buduje kontrolowany błąd o braku biblioteki natywnej. Komunikat wskazuje nazwę biblioteki, funkcję,
 * która jej wymaga, oraz przyczynę zgłoszoną przez środowisko uruchomienia; wskazówka kieruje do
 * sektora provisioningu komponentów, który dostarcza brakujące komponenty.
 *
 * @param module Nazwa brakującej biblioteki natywnej.
 * @param feature Opis funkcji wymagającej biblioteki, w formie dopełniacza.
 * @param cause Wartość zgłoszona przez nieudane ładowanie.
 * @returns Błąd narzędzia o kodzie {@link NATIVE_MODULE_MISSING}.
 */
function missingNativeModule(module: string, feature: string, cause: unknown): ToolError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new ToolError(
    NATIVE_MODULE_MISSING,
    "Brak komponentu natywnego „" + module + "” wymaganego do " + feature + ": " + reason + ".",
    "Komponenty dostarcza sektor provisioningu komponentów (src/provisioning); uruchom krok instalacji komponentów i ponów polecenie.",
  );
}

/**
 * Ładuje bibliotekę natywną asynchronicznie, w chwili użycia funkcji.
 *
 * @param module Nazwa biblioteki, używana w komunikacie błędu.
 * @param feature Opis funkcji wymagającej biblioteki, w formie dopełniacza.
 * @param load Funkcja wykonująca dynamiczny import biblioteki.
 * @returns Załadowany moduł biblioteki.
 * @throws ToolError o kodzie {@link NATIVE_MODULE_MISSING}, gdy ładowanie się nie powiedzie.
 */
async function loadNativeModule<T>(module: string, feature: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    throw missingNativeModule(module, feature, error);
  }
}

/**
 * Ładuje bibliotekę natywną synchronicznie, w chwili użycia funkcji; służy bibliotekom dostępnym
 * wyłącznie przez mechanizm `require`.
 *
 * @param module Nazwa biblioteki, używana w komunikacie błędu.
 * @param feature Opis funkcji wymagającej biblioteki, w formie dopełniacza.
 * @param load Funkcja wykonująca synchroniczne wczytanie biblioteki.
 * @returns Załadowany moduł biblioteki.
 * @throws ToolError o kodzie {@link NATIVE_MODULE_MISSING}, gdy ładowanie się nie powiedzie.
 */
function requireNativeModule<T>(module: string, feature: string, load: () => T): T {
  try {
    return load();
  } catch (error) {
    throw missingNativeModule(module, feature, error);
  }
}

export { NATIVE_MODULE_MISSING, loadNativeModule, missingNativeModule, requireNativeModule };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
