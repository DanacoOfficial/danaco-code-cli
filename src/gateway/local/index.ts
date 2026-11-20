// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/index (sektor bramy Danaco Code).
// Odpowiedzialność: moduł jest jedynym punktem wejścia lokalnej obsługi tokenów modelu: puli kont
//   dostawcy, rotacji, rejestru kont, logowania OAuth kont, wbudowanej bramy sesji oraz towarzyszących
//   jej limitów, dzienników i licznika zużycia. Docelowo ta obsługa należy do zdalnej bramy, a nie do
//   Code CLI, więc cały jej kod leży w katalogu gateway/local, a odwołania spoza katalogu przechodzą
//   wyłącznie przez ten plik. Usunięcie lokalnej obsługi sprowadza się do usunięcia katalogu i
//   odwołań do tego pliku; test architektury pilnuje, by nikt inny nie importował modułów katalogu.
// Zależności: moduły składowe katalogu gateway/local wymienione w instrukcjach reeksportu poniżej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./account-command.ts";
export * from "./account-control.ts";
export * from "./account-limits.ts";
export * from "./account-setup.ts";
export * from "./accounts.ts";
export * from "./engine-gateway.ts";
export * from "./exclusion.ts";
export * from "./gateway-command.ts";
export * from "./headers.ts";
export * from "./json-format.ts";
export * from "./keys.ts";
export * from "./ledger.ts";
export * from "./limits.ts";
export * from "./log.ts";
export * from "./oauth-login.ts";
export * from "./pool.ts";
export * from "./request-info.ts";
export * from "./rotation.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
