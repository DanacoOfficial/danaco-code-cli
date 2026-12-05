// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/remote/index.ts
// Responsibility:   moduł eksportuje narzędzie wyboru celu wykonania oraz usługę wyboru celu, którą sesja przekazuje wykonawcy jako cel narzędzi.
// Dependencies:     definicja narzędzia z modułu target-tool i wybór celu z modułu selection.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { SELECTION_SERVICE, sessionTarget } from "./target-tool.ts";

/** Uporządkowany zbiór narzędzi programu remote. */
const tools: readonly ToolDefinition[] = [sessionTarget];

export { tools, sessionTarget, SELECTION_SERVICE };
export { ENV_NAME, LOCAL_NAME, TargetSelection, hostOf } from "./selection.ts";
export type { RegisteredTarget, SelectionOptions, TargetInfo, TargetSpec } from "./selection.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
