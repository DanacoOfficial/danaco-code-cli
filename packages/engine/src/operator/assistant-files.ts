// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/assistant-files.ts
// Responsibility:   Moduł assistant-files.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator/assistant-files — pliki sterujące asystentów bocznych.
 *
 * Odpowiedzialność: moduł udostępnia sześć plików sterujących asystentów bocznych wbudowanych w
 * program Code CLI (prompty systemowe i opisy umiejętności trzech asystentów) oraz funkcję
 * zapisującą je na dysk w układzie katalogów programu.
 *
 * Zależności: moduł korzysta z plików Markdown wbudowanych jako tekst w sektorze narzędzi natywnych
 * oraz z modułów `node:fs` i `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
