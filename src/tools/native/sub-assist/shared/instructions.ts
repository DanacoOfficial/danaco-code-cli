// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { AssistantProfile } from "./profile.ts";

const PROGRAM_DIRECTORY = join(import.meta.dir, "..");

interface Instructions {
  system: string;
  skill: string;
}

function readPart(directory: string, relative: string): string {
  const path = join(directory, relative);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new ToolError("instructions_missing", "Brak pliku sterującego asystentem: " + path + ".");
  }
  if (text.trim() === "") throw new ToolError("instructions_missing", "Plik sterujący asystentem jest pusty: " + path + ".");
  return text.trim();
}

/** Prompt systemowy i skill asystenta czytane z plików profilu przy każdym żądaniu. */
function loadInstructions(profile: AssistantProfile, directory: string = PROGRAM_DIRECTORY): Instructions {
  return { system: readPart(directory, profile.systemFile), skill: readPart(directory, profile.skillFile) };
}

export { PROGRAM_DIRECTORY, loadInstructions };
export type { Instructions };
