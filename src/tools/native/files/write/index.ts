// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../../core/index.ts";
import { edit } from "./edit.ts";
import { notebookEdit } from "./notebook.ts";
import { write } from "./write.ts";

/** Narzędzia zapisu programu `files` dla rejestru zbiorczego. */
const tools: readonly ToolDefinition[] = [write, edit, notebookEdit];

export { tools, write, edit, notebookEdit };
export type { DiagnosticsProvider, ReadLedger } from "./common.ts";
