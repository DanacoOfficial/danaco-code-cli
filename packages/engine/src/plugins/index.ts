// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plugins/index.ts
// Responsibility:   moduł ponownie eksportuje publiczne symbole składowych modułów podsystemu pluginów i udostępnia jednolity punkt importu dla warstwy integracyjnej Code CLI.
// Dependencies:     moduł agreguje eksporty modułów keys, manifest, marketplace, enable, discovery, plugin-mcp, plugin-hooks, loader, validate oraz model-tools.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
