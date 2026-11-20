// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy programu punktów kontrolnych Code CLI.
// Odpowiedzialność: moduł zestawia definicję narzędzia SessionCheckpoint w tablicę oraz ponownie eksportuje magazyn
// punktów, ustawienia, akcje i sygnał tury wraz z ich typami.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułów checkpoint, store, settings i actions programu punktów
// kontrolnych.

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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
