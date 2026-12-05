// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/checkpoint/index.ts
// Responsibility:   moduł zestawia definicję narzędzia SessionCheckpoint w tablicę oraz ponownie eksportuje magazyn punktów, ustawienia, akcje i sygnał tury wraz z ich typami.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów checkpoint, store, settings i actions programu punktów kontrolnych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { sessionCheckpoint } from "./checkpoint.ts";

/** Niezmienna tablica definicji narzędzi programu punktów kontrolnych: SessionCheckpoint. */
const tools: readonly ToolDefinition[] = [sessionCheckpoint];

export { tools, sessionCheckpoint };
export { connectTurnSignal } from "./checkpoint.ts";
export type { TurnSignal, TurnSubmit } from "./checkpoint.ts";
export { CheckpointStore, BASE_ID } from "./store.ts";
export type { Point, PointKind, CaptureOutcome } from "./store.ts";
export type { WorkspaceRoots, Mode, CheckpointSettings } from "./settings.ts";
export { currentTurn, pointLine, capturePoint, previewRestore, executeRestore } from "./actions.ts";
export type { RestorePreview, RestoreResult } from "./actions.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
