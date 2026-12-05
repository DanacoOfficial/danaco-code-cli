// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/files/delete/index.ts
// Responsibility:   moduł gromadzi i udostępnia publiczną definicję narzędzia usuwania plików programu files na potrzeby rejestru zbiorczego oraz reeksportuje powiązane typy ładunku i ograniczeń usuwania.
// Dependencies:     typ `ToolDefinition` z sektora rdzenia narzędzi oraz moduły `delete` i `targets` tego podkatalogu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { deleteTool } from "./delete.ts";

/** Zbiór publicznych definicji narzędzi usuwania programu files przekazywany rejestrowi zbiorczemu narzędzi. */
const tools: readonly ToolDefinition[] = [deleteTool];

export { tools, deleteTool };
export type { DeletePayload } from "./delete.ts";
export type { Target, DeleteLimits } from "./targets.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
