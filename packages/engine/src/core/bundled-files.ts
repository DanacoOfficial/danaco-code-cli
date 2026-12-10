// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/core/bundled-files.ts
// Responsibility:   Implements bundled-files.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cacheHome } from "@danaco-code-cli/config/platform.ts";
import { EMBEDDED_TEXT_RESOURCES } from "../generated/embedded-resources.ts";

/** Zapisuje wbudowane pliki o wskazanym przedrostku ścieżki logicznej w katalogu pamięci podręcznej hosta i zwraca ten katalog; plik o tej samej treści zostaje bez zmian. */
function materialiseEmbedded(prefix: string): string {
  const target = join(cacheHome(), "bundled", prefix);
  for (const [logicalPath, content] of Object.entries(EMBEDDED_TEXT_RESOURCES)) {
    if (!logicalPath.startsWith(prefix + "/")) continue;
    const path = join(target, logicalPath.slice(prefix.length + 1));
    try {
      if (readFileSync(path, "utf8") === content) continue;
    } catch {
      // plik nie istnieje
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return target;
}

export { materialiseEmbedded };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
