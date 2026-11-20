// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/index (publiczny punkt wejścia sektora launcher Danaco Code).
// Odpowiedzialność: moduł stanowi zbiorczy punkt wejścia sektora przygotowania sesji i ponownie
//   eksportuje publiczne symbole modułów składowych, aby tryb usługi oraz wywołanie z wiersza
//   poleceń korzystały z jednej, stabilnej ścieżki importu oraz z tych samych reguł pliku
//   uruchomienia profilu.
// Zależności: moduły składowe sektora launcher wymienione w instrukcjach ponownego eksportu poniżej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./keys.ts";
export * from "./json.ts";
export * from "./launch-file.ts";
export * from "./system-prompt.ts";
export * from "./session.ts";
export * from "./arguments.ts";
export * from "./boot.ts";
export * from "./slash.ts";
export * from "./login.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
