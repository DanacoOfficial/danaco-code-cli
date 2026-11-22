// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł stanowi publiczny punkt agregacji sektora uprawnień i ponownie eksportuje
//   symbole modułów składowych, obejmujące typy uprawnień, tryby, decyzje bramki, reguły i ich
//   dopasowanie, schemat oraz ładowanie ustawień, analizę poleceń powłoki, rozwiązywanie ścieżek,
//   zakres katalogów, klasyfikację, propozycje i aktualizacje uprawnień, integrację serwerów MCP,
//   bramkę uprawnień oraz jej kontekst.
// Zależności: moduł ponownie eksportuje zawartość pozostałych modułów sektora uprawnień i nie
//   definiuje własnych symboli.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------
export * from "./types.ts";
export * from "./modes.ts";
export * from "./decision.ts";
export * from "./keys.ts";
export * from "./rule-syntax.ts";
export * from "./glob.ts";
export * from "./rule-match.ts";
export * from "./rules.ts";
export * from "./settings-schema.ts";
export * from "./settings-sources.ts";
export * from "./settings-loader.ts";
export * from "./rule-store.ts";
export * from "./shell-parser.ts";
export * from "./command.ts";
export * from "./path-resolve.ts";
export * from "./directory-scope.ts";
export * from "./tool-paths.ts";
export * from "./classifier.ts";
export * from "./classifier-prompt.ts";
export * from "./auto-mode.ts";
export * from "./updates.ts";
export * from "./suggestions.ts";
export * from "./mcp.ts";
export * from "./gate.ts";
export * from "./context.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
