// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
/**
 * Moduł: tools — publiczny interfejs sektora narzędzi wbudowanych.
 *
 * Odpowiedzialność: moduł ponownie eksportuje kontrakt narzędzia, adapter uprawnień i rejestr
 * narzędzi, aby podsystemy dołączały swoje moduły przez jeden punkt wejścia.
 *
 * Zależności: moduł agreguje eksporty modułów `tool`, `permission-adapter` i `registry`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

export * from "./tool.ts";
export * from "./permission-adapter.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
