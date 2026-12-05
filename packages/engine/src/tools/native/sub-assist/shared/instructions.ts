// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/instructions.ts
// Responsibility:   Moduł instructions.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readResource } from "../../../../core/resources.ts";
import { ToolError } from "../../core/index.ts";
import type { AssistantProfile } from "./profile.ts";

const PROGRAM_DIRECTORY = join(import.meta.dir, "..");
/** Ścieżka logiczna katalogu plików sterujących asystentami, odczytywanych loaderem zasobów. */
const RESOURCE_DIRECTORY = "tools/native/sub-assist";

interface Instructions {
  system: string;
  skill: string;
}

/** Odczytuje plik sterujący z podanego katalogu albo, gdy katalog nie jest wskazany, z zasobów programu. */
function readPart(directory: string | undefined, relative: string): string {
  const path = directory === undefined ? `${RESOURCE_DIRECTORY}/${relative}` : join(directory, relative);
  let text: string;
  try {
    text = directory === undefined ? readResource(path) : readFileSync(path, "utf8");
  } catch {
    throw new ToolError("instructions_missing", "Brak pliku sterującego asystentem: " + path + ".");
  }
  if (text.trim() === "") throw new ToolError("instructions_missing", "Plik sterujący asystentem jest pusty: " + path + ".");
  return text.trim();
}

/** Prompt systemowy i skill asystenta czytane z plików profilu przy każdym żądaniu; bez katalogu z zasobów programu. */
function loadInstructions(profile: AssistantProfile, directory?: string): Instructions {
  return { system: readPart(directory, profile.systemFile), skill: readPart(directory, profile.skillFile) };
}

export { PROGRAM_DIRECTORY, loadInstructions };
export type { Instructions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
