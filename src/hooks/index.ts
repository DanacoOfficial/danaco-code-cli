// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: publiczny interfejs sektora hooków (sektor hooków Danaco Code).
// Odpowiedzialność: moduł zbiera i udostępnia na zewnątrz publiczny interfejs sektora hooków,
//   reeksportując zdarzenia, punkty rozszerzenia, kontrakty, rejestr, dyspozytor, klucze
//   konfiguracji oraz wszystkie moduły warstwy Danaco.
// Zależności: moduły sektora hooków i warstwy Danaco wskazane w reeksportach.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export * from "./events.ts";
export * from "./sites.ts";
export * from "./types.ts";
export * from "./registry.ts";
export * from "./dispatcher.ts";
export * from "./keys.ts";
export * from "./user-hooks.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
