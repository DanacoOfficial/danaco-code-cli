// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";

const LANGUAGE_SERVICE = "lsp";
const PROJECT_FILES_SERVICE = "files";

/** Wiersze i kolumny od 1, kolumny w jednostkach UTF-16. */
interface LanguageTextEdit {
  path: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  newText: string;
}

interface LanguageRenameRequest {
  file: string;
  line: number;
  column: number;
  newName: string;
  root: string;
  timeoutMs: number;
  signal: AbortSignal;
}

interface LanguageRenameResult {
  edits: LanguageTextEdit[];
  server: string;
}

interface LanguageProblem {
  line: number;
  column: number;
  message: string;
  severity?: "error" | "warning" | "information" | "hint";
}

/** Interfejs programu `lsp`; `null` oznacza brak serwera dla pliku albo upływ limitu. */
interface LanguageService {
  rename(request: LanguageRenameRequest): Promise<LanguageRenameResult | null>;
  diagnostics?(request: { file: string; root: string; timeoutMs: number }): Promise<LanguageProblem[] | null>;
}

interface ProjectFilesService {
  list(request: { root: string; limit: number }): Promise<string[] | null>;
}

function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return null;
    throw failure;
  }
}

export { LANGUAGE_SERVICE, PROJECT_FILES_SERVICE, optionalService };
export type { LanguageTextEdit, LanguageRenameRequest, LanguageRenameResult, LanguageProblem, LanguageService, ProjectFilesService };
