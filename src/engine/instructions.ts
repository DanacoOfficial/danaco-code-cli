// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Instrukcje projektu (`DANACO.md`) w treści systemowej, ładowane raz na start sesji.

import { homedir } from "node:os";
import { join } from "node:path";
import type { EnvSource } from "../config/index.ts";
import { loadInstructions, mergeInstructions, resolveMemoryConfig } from "../memory/index.ts";

interface SystemInstructions {
  text: string;
  fileCount: number;
  withheld: string[];
}

const NONE: SystemInstructions = { text: "", fileCount: 0, withheld: [] };

/** Błąd odczytu nie przerywa sesji: instrukcje są dodatkiem do promptu. */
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

function withheldNotice(withheld: readonly string[]): string {
  if (withheld.length === 0) return "";
  return `Some instruction files were not loaded:\n${withheld.map((line) => `- ${line}`).join("\n")}`;
}

function describeWithheld(instructions: SystemInstructions): string {
  return withheldNotice(instructions.withheld);
}

export { describeWithheld, loadSystemInstructions, withheldNotice };
export type { SystemInstructions };
