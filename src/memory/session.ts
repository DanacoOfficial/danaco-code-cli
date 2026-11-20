// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Port pamięci dla potoku sesji: pliki instrukcji, zdarzenia załadowania, limity treści, ponowne
// ładowanie przy zmianie cwd oraz magazyn pamięci automatycznej (zakresy project/user/session,
// tryby on/off/paused, zapis wyciągu po turze).

import { join } from "node:path";
import type { EnvSource } from "../config/index.ts";
import type { StateStore } from "../core/index.ts";
import type { MemorySession } from "../engine/pipeline-ports.ts";
import {
  contentLimits as computeContentLimits,
  hashInstructions,
  instructionsLoadedEvents,
  loadInstructionsSync,
} from "./instructions.ts";
import type { ContentLimitReport, InstructionFile, InstructionSources, LoadReason } from "./instructions.ts";
import { resolveMemoryConfig } from "./keys.ts";
import type { MemoryType } from "./memory-file.ts";
import { createMemoryStore } from "./memory-store.ts";
import type { MemoryCommand, MemoryEvent, MemoryMode, MemoryScope, MemoryState, MemoryView } from "./memory-store.ts";

/** Kandydat wyciągu po turze; `source`, `pinned` i numery sekwencji dodaje magazyn. */
interface AutoMemoryEntry {
  readonly id: string;
  readonly scope: MemoryScope;
  readonly kind: MemoryType;
  readonly text: string;
  readonly tags: readonly string[];
}

interface MemorySessionInput {
  readonly cwd: string;
  readonly home: string;
  readonly env?: EnvSource;
  readonly sessionId?: string;
  readonly projectRoot?: string;
  readonly userConfigDir?: string;
  readonly managedDir?: string;
  readonly managedContent?: string;
  readonly additionalDirectories?: readonly string[];
  readonly excludedDirectories?: readonly string[];
}

/** Port A3 z magazynem pamięci; `autoExtraction`/`setMode` budują komendy dla `SessionKernel`. */
interface MemorySessionPort extends MemorySession {
  readonly store: StateStore<MemoryState, MemoryEvent, MemoryCommand, MemoryView>;
  autoExtraction(entries: readonly AutoMemoryEntry[]): MemoryCommand;
  setMode(mode: MemoryMode): MemoryCommand;
}

async function createMemorySession(input: MemorySessionInput): Promise<MemorySessionPort> {
  const env: EnvSource = input.env ?? process.env;
  const config = resolveMemoryConfig(env);
  const sessionId = input.sessionId ?? "";
  const store = createMemoryStore(config);

  const sourcesFor = (cwd: string): InstructionSources => ({
    cwd,
    homeDir: input.home,
    userConfigDir: input.userConfigDir ?? join(input.home, config.configDirName),
    ...(input.projectRoot !== undefined && { projectRoot: input.projectRoot }),
    ...(input.managedDir !== undefined && { managedDir: input.managedDir }),
    ...(input.managedContent !== undefined && { managedContent: input.managedContent }),
    ...(input.additionalDirectories !== undefined && { additionalDirectories: input.additionalDirectories }),
    ...(input.excludedDirectories !== undefined && { excludedDirectories: input.excludedDirectories }),
  });

  const load = (cwd: string): readonly InstructionFile[] => {
    try {
      return loadInstructionsSync(sourcesFor(cwd), config).loaded;
    } catch {
      return [];
    }
  };

  let files = load(input.cwd);
  let hash = hashInstructions(files);

  return {
    files: () => files,
    loadedEvents: (reason: LoadReason) => instructionsLoadedEvents(sessionId, files, reason),
    contentLimits: (windowTokens: number): ContentLimitReport => computeContentLimits(files, config, windowTokens),
    reloadForCwd: (cwd: string): boolean => {
      const reloaded = load(cwd);
      const next = hashInstructions(reloaded);
      if (next === hash) return false;
      files = reloaded;
      hash = next;
      return true;
    },
    instructionsHash: () => hash,
    store,
    autoExtraction: (entries: readonly AutoMemoryEntry[]): MemoryCommand => ({ type: "memory.autoExtract", actor: "model", payload: { entries } }),
    setMode: (mode: MemoryMode): MemoryCommand => ({ type: "memory.setMode", actor: "operator", payload: { mode } }),
  };
}

export { createMemorySession };
export type { AutoMemoryEntry, MemorySessionInput, MemorySessionPort };
