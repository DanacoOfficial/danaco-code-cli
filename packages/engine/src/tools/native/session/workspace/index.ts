// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/workspace/index.ts
// Responsibility:   moduł zestawia definicję narzędzia SessionWorkspace w tablicę oraz ponownie eksportuje dostęp do przestrzeni roboczej, stan trwały i odczyt stanu repozytoriów wraz z typami.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów workspace, access, state i repo programu przestrzeni roboczej.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { sessionWorkspace } from "./workspace.ts";

/** Niezmienna tablica definicji narzędzi programu przestrzeni roboczej: SessionWorkspace. */
const tools: readonly ToolDefinition[] = [sessionWorkspace];

export { tools, sessionWorkspace };
export type { WorkspaceSearch, WorkspaceCheckpoints, CheckpointPoint } from "./workspace.ts";
export { createWorkspaceAccess, variableName } from "./access.ts";
export type { WorkspaceAccess, WorkspaceHost, WorkspaceOp, ResolvedAddress } from "./access.ts";
export { loadState } from "./state.ts";
export type { RootMode, WorkspaceRoot, WorkspaceState } from "./state.ts";
export { parseStatus, parseNumstat } from "./repo.ts";
export type { RepoStatus, RepoDiff, FileDelta } from "./repo.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
