// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu git. Odpowiada za grupę zmiennych TOOLS_GIT i jej odczyt
// z przekazanego środowiska.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Grupa zmiennych TOOLS_GIT ---
/** Grupa zmiennych podsystemu git z wartościami domyślnymi pierwowzoru. */
const TOOLS_GIT = defineGroup("TOOLS_GIT", {
  TIMEOUT_S: { kind: "number", fallback: 30 },
  KILL_GRACE_MS: { kind: "number", fallback: 2000 },
  PROTECTED_BRANCHES: { kind: "list", fallback: ["main", "master", "release/*"] },
  CONVENTIONAL_COMMITS: { kind: "string", fallback: "1" },
  PROTECTED_PATHS: { kind: "list", fallback: [] },
  STATUS_LIMIT_DEFAULT: { kind: "number", fallback: 200 },
  STATUS_LIMIT_MAX: { kind: "number", fallback: 5000 },
  LOG_MAX_COUNT_DEFAULT: { kind: "number", fallback: 30 },
  LOG_MAX_COUNT_MAX: { kind: "number", fallback: 500 },
  LOG_SKIP_MAX: { kind: "number", fallback: 1000000 },
  CONTEXT_DEFAULT: { kind: "number", fallback: 3 },
  CONTEXT_MAX: { kind: "number", fallback: 200 },
  MESSAGE_MAX_CHARS: { kind: "number", fallback: 20000 },
  ERROR_MESSAGE_MAX_CHARS: { kind: "number", fallback: 600 },
  HEADER_PREVIEW_CHARS: { kind: "number", fallback: 80 },
  BLOCKED_FILES_SHOWN: { kind: "number", fallback: 5 },
  SHORT_HASH_CHARS: { kind: "number", fallback: 9 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 10000 },
  PREVIEW_DIR: { kind: "string", fallback: "preview/diffs" },
  OVERFLOW_DIR: { kind: "string", fallback: "tools-results" },
});

/** Dodatkowe ścieżki chronione kontroli ścieżek (lista rozdzielona dwukropkami). */
const TOOLS_FILES_PATHS = defineGroup("TOOLS_FILES", {
  PATHS_PROTECTED: { kind: "string", fallback: "" },
});

// --- Odczytane ustawienia ---
/** Ustawienia podsystemu git po odczycie; `home` to zmienna HOME hosta. */
interface GitSettings {
  timeoutS: number;
  killGraceMs: number;
  protectedBranches: string[];
  conventionalCommits: boolean;
  protectedPaths: string[];
  statusLimitDefault: number;
  statusLimitMax: number;
  logMaxCountDefault: number;
  logMaxCountMax: number;
  logSkipMax: number;
  contextDefault: number;
  contextMax: number;
  messageMaxChars: number;
  errorMessageMaxChars: number;
  headerPreviewChars: number;
  blockedFilesShown: number;
  shortHashChars: number;
  resultMaxChars: number;
  previewDir: string;
  overflowDir: string;
  home: string;
}

/**
 * Czyta ustawienia z podanego środowiska. Limit czasu wynosi co najmniej sekundę, a wymóg
 * Conventional Commits wyłącza wyłącznie wartość `0`.
 */
function readGitSettings(env: EnvSource): GitSettings {
  const values = readGroup(TOOLS_GIT, env);
  const guard = readGroup(TOOLS_FILES_PATHS, env);
  const entries = (guard.PATHS_PROTECTED ?? "").split(":").map((item) => item.trim()).filter((item) => item.length > 0);
  return {
    timeoutS: Math.max(1, Math.floor(values.TIMEOUT_S)),
    killGraceMs: values.KILL_GRACE_MS,
    protectedBranches: values.PROTECTED_BRANCHES,
    conventionalCommits: values.CONVENTIONAL_COMMITS.trim() !== "0",
    protectedPaths: [...entries, ...values.PROTECTED_PATHS],
    statusLimitDefault: values.STATUS_LIMIT_DEFAULT,
    statusLimitMax: values.STATUS_LIMIT_MAX,
    logMaxCountDefault: values.LOG_MAX_COUNT_DEFAULT,
    logMaxCountMax: values.LOG_MAX_COUNT_MAX,
    logSkipMax: values.LOG_SKIP_MAX,
    contextDefault: values.CONTEXT_DEFAULT,
    contextMax: values.CONTEXT_MAX,
    messageMaxChars: values.MESSAGE_MAX_CHARS,
    errorMessageMaxChars: values.ERROR_MESSAGE_MAX_CHARS,
    headerPreviewChars: values.HEADER_PREVIEW_CHARS,
    blockedFilesShown: values.BLOCKED_FILES_SHOWN,
    shortHashChars: values.SHORT_HASH_CHARS,
    resultMaxChars: values.RESULT_MAX_CHARS,
    previewDir: values.PREVIEW_DIR,
    overflowDir: values.OVERFLOW_DIR,
    home: env["HOME"] ?? "",
  };
}

export { TOOLS_GIT, TOOLS_FILES_PATHS, readGitSettings };
export type { GitSettings };
