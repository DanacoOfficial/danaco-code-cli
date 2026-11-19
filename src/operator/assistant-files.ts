// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Sześć plików sterujących asystentów bocznych wbudowanych w program Code CLI.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import subcorSystem from "../tools/native/sub-assist/coordinator/prompts/subcor-assist.md" with { type: "text" };
import subcorSkill from "../tools/native/sub-assist/coordinator/skills/subcor-assist/SKILL.md" with { type: "text" };
import subpromSystem from "../tools/native/sub-assist/prompts/subprom-assist.md" with { type: "text" };
import subpromSkill from "../tools/native/sub-assist/skills/subprom-assist/SKILL.md" with { type: "text" };
import subverSystem from "../tools/native/sub-assist/verifier/prompts/subver-assist.md" with { type: "text" };
import subverSkill from "../tools/native/sub-assist/verifier/skills/subver-assist/SKILL.md" with { type: "text" };

/** Klucz: ścieżka z profilu asystenta. */
const ASSISTANT_FILES: Readonly<Record<string, string>> = {
  "prompts/subprom-assist.md": subpromSystem,
  "skills/subprom-assist/SKILL.md": subpromSkill,
  "coordinator/prompts/subcor-assist.md": subcorSystem,
  "coordinator/skills/subcor-assist/SKILL.md": subcorSkill,
  "verifier/prompts/subver-assist.md": subverSystem,
  "verifier/skills/subver-assist/SKILL.md": subverSkill,
};

/** Zapisuje pliki w układzie programu. */
function unpackAssistantFiles(directory: string): string {
  for (const [relative, text] of Object.entries(ASSISTANT_FILES)) {
    const path = join(directory, relative);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, text, { mode: 0o600 });
  }
  return directory;
}

export { ASSISTANT_FILES, unpackAssistantFiles };
