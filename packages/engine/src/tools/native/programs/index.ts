// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/programs/index.ts
// Responsibility:   moduł składa publiczną powierzchnię grupy programów katalogu. Zestawia zbiór definicji narzędzi udostępnianych integratorowi oraz reeksportuje typy i usługi wykorzystywane przez pozostałe grupy narzędzi natywnych.
// Dependencies:     definicje narzędzi przeglądania, opisu, uruchamiania i wyszukiwania programów oraz typ `ToolDefinition` z sektora współdzielonego narzędzi natywnych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { catalogTool, categoryTools } from "./browse.ts";
import { describeTool } from "./describe.ts";
import { runTool } from "./run.ts";
import { searchTool } from "./search.ts";

/**
 * Zbiór definicji narzędzi grupy programów katalogu udostępnianych integratorowi. Obejmuje cztery
 * narzędzia wspólne (wyszukiwanie, przegląd katalogu, opis karty oraz uruchomienie) oraz po jednym
 * narzędziu na kategorię katalogu zbudowanym z tabeli nazw kategorii.
 */
const tools: readonly ToolDefinition[] = [searchTool as ToolDefinition, catalogTool as ToolDefinition, describeTool as ToolDefinition, runTool as ToolDefinition, ...categoryTools()];

export { tools };
export { categoryTools, categoryNames } from "./browse.ts";
export type { CategoryName } from "./browse.ts";
export { programsCards } from "./api.ts";
export type { ProgramsCards } from "./api.ts";
export type { CommandReview } from "./precheck.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
