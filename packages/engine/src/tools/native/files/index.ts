// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/files/index.ts
// Responsibility:   moduł stanowi pojedynczy punkt wejścia programu files i udostępnia publiczne definicje narzędzi odczytu pliku, wyszukiwania plików, wyszukiwania treści oraz odczytu metadanych, a także interfejs programowy programu i funkcje stanu odczytów wykorzystywane przez pozostałe sektory produktu.
// Dependencies:     typ `ToolDefinition` z sektora rdzenia narzędzi oraz moduły `read`, `searchcontent`, `searchfile`, `stat`, `api` i `state` tego programu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { read } from "./read.ts";
import { searchContent } from "./searchcontent.ts";
import { searchFile } from "./searchfile.ts";
import { stat } from "./stat.ts";

/**
 * Uporządkowany zbiór publicznych definicji narzędzi programu files, przekazywany rejestrowi
 * narzędzi produktu podczas inicjalizacji środowiska wykonawczego.
 */
const tools: readonly ToolDefinition[] = [read, searchFile, searchContent, stat];

export { tools, read, searchFile, searchContent, stat };
export { filesApi } from "./api.ts";
export type { FilesApi } from "./api.ts";
export { lastRead, recordRead, readState } from "./state.ts";
export type { ReadRecord } from "./state.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
