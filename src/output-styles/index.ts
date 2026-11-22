// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: publiczny punkt wejścia pakietu stylów wyjścia Danaco Code.
// Odpowiedzialność: moduł ponownie eksportuje publiczne definicje typów, funkcje rejestru oraz
// procedury wczytywania i wyboru stylów wyjścia, udostępniając je jako pojedynczą, spójną
// powierzchnię importu dla pozostałych części produktu.
// Zależności: moduł agreguje eksporty modułów styles, keys, loader, select oraz enforce tego pakietu i
// nie wprowadza własnej logiki.

export * from "./styles.ts";
export * from "./keys.ts";
export * from "./loader.ts";
export * from "./select.ts";
export * from "./enforce.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
