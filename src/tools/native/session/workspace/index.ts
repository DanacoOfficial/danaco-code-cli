// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy programu przestrzeni roboczej Code CLI.
// Odpowiedzialność: moduł zestawia definicję narzędzia SessionWorkspace w tablicę oraz ponownie eksportuje dostęp do
// przestrzeni roboczej, stan trwały i odczyt stanu repozytoriów wraz z typami.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułów workspace, access, state i repo programu przestrzeni roboczej.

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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
