// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: publiczny indeks podsystemu pluginów produktu Danaco Code.
// Odpowiedzialność: moduł ponownie eksportuje publiczne symbole składowych modułów podsystemu
// pluginów i udostępnia jednolity punkt importu dla warstwy integracyjnej Code CLI.
// Zależności: moduł agreguje eksporty modułów keys, manifest, marketplace, enable, discovery,
// plugin-mcp, plugin-hooks, loader, validate oraz model-tools.

export * from "./keys.ts";
export * from "./manifest.ts";
export * from "./marketplace.ts";
export * from "./enable.ts";
export * from "./discovery.ts";
export * from "./plugin-mcp.ts";
export * from "./plugin-hooks.ts";
export * from "./loader.ts";
export * from "./validate.ts";
export * from "./model-tools.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
