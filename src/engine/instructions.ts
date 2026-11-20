// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Instrukcje projektu (DANACO.md) i podział promptu na bloki statyczny/dynamiczny.

import { homedir } from "node:os";
import { join } from "node:path";
import type { TextBlockParam } from "../sdk/types.ts";
import type { EnvSource } from "../config/index.ts";
import { loadInstructions, mergeInstructions, resolveMemoryConfig, segmentFor } from "../memory/index.ts";
import type { InstructionFile } from "../memory/index.ts";
import type { MemorySession, SystemPromptParts } from "./pipeline-ports.ts";

interface SystemInstructions {
  text: string;
  fileCount: number;
  withheld: string[];
}

const NONE: SystemInstructions = { text: "", fileCount: 0, withheld: [] };

// Błąd odczytu nie przerywa sesji; instrukcje są dodatkiem do promptu.
async function loadSystemInstructions(env: EnvSource, cwd: string, home: string = homedir()): Promise<SystemInstructions> {
  const config = resolveMemoryConfig(env);
  try {
    const result = await loadInstructions({ cwd, homeDir: home, userConfigDir: join(home, config.configDirName) }, config);
    if (result.loaded.length === 0 && result.withheld.length === 0) return NONE;
    return {
      text: result.loaded.length === 0 ? "" : mergeInstructions(result.loaded),
      fileCount: result.loaded.length,
      withheld: result.withheld.map((file) => `${file.path}: ${file.why}`),
    };
  } catch {
    return NONE;
  }
}

// Notatka o plikach pominiętych; pusty napis, gdy niczego nie pominięto.
function withheldNotice(withheld: readonly string[]): string {
  if (withheld.length === 0) return "";
  return `Some instruction files were not loaded:\n${withheld.map((line) => `- ${line}`).join("\n")}`;
}

function describeWithheld(instructions: SystemInstructions): string {
  return withheldNotice(instructions.withheld);
}

interface BuildSystemPromptOptions {
  globalStrategy?: boolean;
  withheld?: readonly string[];
}

function instructionBlockText(file: InstructionFile): string {
  return `# ${file.path}\n\n${file.content.trim()}`;
}

// Prefiks stały -> staticBlocks; pliki pamięci -> dynamicBlocks z etykietą segmentu; projectBlocks
// zbiera bloki T1 (Project/Local) dla rozmieszczenia znaczników A1.
function buildSystemPrompt(base: string, memory: MemorySession, options: BuildSystemPromptOptions = {}): SystemPromptParts {
  const staticBlocks: TextBlockParam[] = [{ type: "text", text: base }];
  const dynamicBlocks = memory.files().map((file) => ({ text: instructionBlockText(file), segment: segmentFor(file.type) }));
  const projectBlocks = new Set(dynamicBlocks.filter((block) => block.segment === "T1").map((block) => block.text));
  return {
    staticBlocks,
    dynamicBlocks,
    projectBlocks,
    globalStrategy: options.globalStrategy ?? false,
    withheld: [...(options.withheld ?? [])],
  };
}

// Składa bloki: prefiks stały, znacznik granicy A1, bloki dynamiczne. Bez dynamicznych brak granicy.
function assembleSystemBlocks(parts: SystemPromptParts, boundaryMarker: string): TextBlockParam[] {
  const dynamic: TextBlockParam[] = parts.dynamicBlocks.map((block) => ({ type: "text", text: block.text }));
  if (dynamic.length === 0) return [...parts.staticBlocks];
  return [...parts.staticBlocks, { type: "text", text: boundaryMarker }, ...dynamic];
}

export { assembleSystemBlocks, buildSystemPrompt, describeWithheld, loadSystemInstructions, withheldNotice };
export type { BuildSystemPromptOptions, SystemInstructions };
