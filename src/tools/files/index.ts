// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Definicje narzędzi plikowych (Read, Write, Edit, NotebookEdit, Stat, SearchFile, SearchContent)
// i ich rejestracja w rejestrze.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { EDIT } from "./edit.ts";
import { NOTEBOOK_EDIT } from "./notebook.ts";
import { READ } from "./read.ts";
import { SEARCH_CONTENT } from "./searchcontent.ts";
import { SEARCH_FILE } from "./searchfile.ts";
import { STAT } from "./stat.ts";
import { WRITE } from "./write.ts";

/** Narzędzia podsystemu files w kolejności oryginału. */
const FILES_TOOLS: ToolDefinition[] = [READ, WRITE, EDIT, NOTEBOOK_EDIT, STAT, SEARCH_FILE, SEARCH_CONTENT];

function registerFiles(registry: ToolRegistry): void {
  for (const tool of FILES_TOOLS) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { FILES_TOOLS, registerFiles };
export { TOOLS_FILES, readFilesSettings } from "./settings.ts";
export type { FilesSettings } from "./settings.ts";
