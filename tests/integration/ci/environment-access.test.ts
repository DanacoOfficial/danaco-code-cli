// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/ci/environment-access.test.ts
// Responsibility:   Test pilnujący, że środowisko procesu czyta wyłącznie moduł konfiguracji packages/config/src/environment.ts; żaden inny plik źródłowy aplikacji, pakietów, usług i narzędzi nie sięga po process.env, Bun.env ani import.meta.env.
// Dependencies:     bun:test, node:fs, node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Katalog główny repozytorium. */
const REPOSITORY = resolve(import.meta.dir, "..", "..", "..");

/** Jedyny plik, który wolno czytać środowisko procesu. */
const ALLOWED = "packages/config/src/environment.ts";

/** Katalogi składników, których pliki źródłowe podlegają kontroli. */
const COMPONENT_KINDS: readonly string[] = ["apps", "packages", "services", "tools"];

/** Wzorzec bezpośredniego odczytu środowiska procesu (Node, Bun, bundler). */
const DIRECT_ACCESS = /\b(?:process\.env|Bun\.env|import\.meta\.env|Deno\.env)\b/;

/**
 * Zwraca wiersze tekstu, które czytają środowisko procesu bezpośrednio.
 *
 * @param text Treść pliku źródłowego.
 * @returns Numery wierszy (od 1) z bezpośrednim odczytem; wiersze będące komentarzami są pomijane.
 */
function findDirectAccess(text: string): number[] {
  const found: number[] = [];
  text.split("\n").forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
    if (DIRECT_ACCESS.test(line)) found.push(index + 1);
  });
  return found;
}

/**
 * Wypisuje pliki źródłowe składników (poza testami i zależnościami).
 *
 * @returns Ścieżki względem korzenia repozytorium.
 */
function sourceFiles(): string[] {
  const files: string[] = [];
  for (const kind of COMPONENT_KINDS) {
    const base = join(REPOSITORY, kind);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { recursive: true })) {
      const relative = `${kind}/${String(entry).replaceAll("\\", "/")}`;
      if (!relative.endsWith(".ts") || relative.includes("/node_modules/") || relative.includes("/tests/") || relative.includes("/generated/")) continue;
      files.push(relative);
    }
  }
  return files.sort();
}

test("the environment of the process is read only by the configuration module", () => {
  const violations = sourceFiles()
    .filter((file) => file !== ALLOWED)
    .flatMap((file) => findDirectAccess(readFileSync(join(REPOSITORY, file), "utf8")).map((line) => `${file}:${line}`));
  expect(violations).toEqual([]);
});

test("the configuration module exists and is the one place that reads the process environment", () => {
  expect(findDirectAccess(readFileSync(join(REPOSITORY, ALLOWED), "utf8"))).toHaveLength(1);
});

test("the detector reports each way of reading the environment and ignores comments", () => {
  expect(findDirectAccess("const a = process.env.HOME;")).toEqual([1]);
  expect(findDirectAccess("x\nconst b = process.env[\"PATH\"];")).toEqual([2]);
  expect(findDirectAccess("const c = Bun.env.PATH;")).toEqual([1]);
  expect(findDirectAccess("const d = import.meta.env.MODE;")).toEqual([1]);
  expect(findDirectAccess("// process.env w komentarzu\n * Bun.env w bloku")).toEqual([]);
  expect(findDirectAccess("const env = injected.env;")).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
