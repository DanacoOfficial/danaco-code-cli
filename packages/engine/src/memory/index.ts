// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory — publiczny interfejs sektora pamięci produktu.
 *
 * Odpowiedzialność: moduł agreguje i ponownie eksportuje publiczne symbole składowych sektora
 * pamięci, to jest klucze konfiguracji, obsługę plików instrukcji projektu, pliki instrukcji
 * zagnieżdżone, plik pamięci tematycznej, magazyn stanu pamięci oraz wyszukiwanie pełnotekstowe,
 * udostępniając je jako jeden punkt importu dla pozostałych części produktu.
 *
 * Zależności: moduł ponownie eksportuje symbole modułów `keys`, `instructions`, `nested`,
 * `memory-file`, `memory-store` oraz `search` tego sektora.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

export * from "./keys.ts";
export * from "./instructions.ts";
export * from "./nested.ts";
export * from "./memory-file.ts";
export * from "./memory-store.ts";
export * from "./search.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
