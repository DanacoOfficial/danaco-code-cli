// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { statSync } from "node:fs";
import type { ToolContext } from "../core/index.ts";
import { readFilesSettings } from "./settings.ts";
import { lastRead, recordRead } from "./state.ts";
import { blockedNames, gitRoot, listGit, listTree } from "./walk.ts";
import type { ListOptions } from "./walk.ts";

const SKIPPED_PRESETS = ["vcs", "deps", "build", "cache"];

/** Interfejs programu `files`: wykaz plików projektu (`list`) oraz skrót ostatniego odczytu (`seen`) i jego zapis (`note`). */
interface FilesApi {
  list(context: ToolContext, request: { root: string; limit: number }): Promise<string[]>;
  seen(context: ToolContext, path: string): string | null;
  note(context: ToolContext, path: string, sha256: string): void;
}

const filesApi: FilesApi = {
  async list(context, request) {
    const root = context.guard.check("read", request.root, context.cwd);
    const options: ListOptions = { root, includeHidden: false, maxDepth: 0, blockedNames: blockedNames(SKIPPED_PRESETS), excluded: () => false, maxEntries: request.limit };
    const fromGit = gitRoot(root) === null ? null : await listGit(context, options, readFilesSettings(context.env).searchTimeoutS * 1000);
    const listing = fromGit ?? (await listTree(context, options));
    return listing.candidates.filter((candidate) => candidate.type === "f").slice(0, request.limit).map((candidate) => candidate.rel);
  },
  seen: (context, path) => lastRead(context, path)?.sha256 ?? null,
  note(context, path, sha256) {
    try {
      const stat = statSync(path);
      recordRead(context, path, { sha256, mtimeMs: stat.mtimeMs, size: stat.size, lines: lastRead(context, path)?.lines ?? 0, partial: false, at: context.clock.now() });
    } catch {
      return;
    }
  },
};

export { filesApi };
export type { FilesApi };
