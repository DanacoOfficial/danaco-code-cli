// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/config/load-groups.ts
// Responsibility:   Ładuje wszystkie moduły deklarujące grupy zmiennych środowiska (defineGroup) i zwraca zebrany katalog grup; używa go generator .env.example i testy konfiguracji.
// Dependencies:     moduł config/group; node:fs, node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { definedGroups } from "@danaco-code-cli/config/group.ts";
import type { Group, Members } from "@danaco-code-cli/config/group.ts";

/**
 * Zwraca katalog główny repozytorium (dwa poziomy nad katalogiem narzędzia).
 *
 * @returns Bezwzględna ścieżka korzenia repozytorium.
 */
function repositoryRoot(): string {
  return resolve(import.meta.dir, "..", "..");
}

/**
 * Zwraca katalogi źródeł składników, które mogą deklarować grupy: aplikacje, pakiety i usługi.
 *
 * @param root Korzeń repozytorium.
 * @returns Ścieżki katalogów `src` względem korzenia.
 */
function sourceDirectories(root: string): string[] {
  const found: string[] = [];
  for (const kind of ["apps", "packages", "services"]) {
    const base = join(root, kind);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base).sort()) {
      if (existsSync(join(base, name, "src"))) found.push(join(kind, name, "src"));
    }
  }
  return found;
}

/**
 * Importuje każdy moduł źródłowy deklarujący grupę zmiennych i zwraca katalog grup zadeklarowanych w kodzie źródłowym (grupy próbne z testów są pomijane).
 *
 * @param root Korzeń repozytorium (domyślnie korzeń tego repozytorium).
 * @returns Lista grup zdefiniowanych w procesie.
 */
async function loadAllGroups(root: string = repositoryRoot()): Promise<Group<Members>[]> {
  const declared = new Set<string>();
  for (const directory of sourceDirectories(root)) {
    const absolute = join(root, directory);
    for (const entry of readdirSync(absolute, { recursive: true })) {
      const relative = String(entry).replaceAll("\\", "/");
      if (!relative.endsWith(".ts") || relative.endsWith("config/group.ts")) continue;
      const path = join(absolute, relative);
      const text = readFileSync(path, "utf8");
      if (!text.includes("defineGroup(")) continue;
      for (const match of text.matchAll(/defineGroup\(\s*"([A-Z0-9_]+)"/g)) declared.add(match[1] as string);
      await import(path);
    }
  }
  return definedGroups().filter((group) => declared.has(group.group));
}

export { loadAllGroups, repositoryRoot, sourceDirectories };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
