// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/build/build-desktop.ts
// Responsibility:   Budowa aplikacji desktop: pakuje proces główny (ESM), preload (CJS) i skrypt strony oraz kopiuje stronę i styl do katalogu wyjściowego (domyślnie apps/desktop/dist).
// Dependencies:     Bun.build, node:fs, node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

/** Korzeń repozytorium. */
const REPOSITORY = resolve(import.meta.dir, "..", "..");

/** Katalog źródeł aplikacji desktop. */
const SOURCES = join(REPOSITORY, "apps", "desktop", "src");

/** Domyślny katalog wyjściowy budowy. */
const DEFAULT_OUTPUT = join(REPOSITORY, "apps", "desktop", "dist");

/** Wynik budowy: ścieżki plików utworzonych w katalogu wyjściowym. */
interface BuildResult {
  outputDirectory: string;
  files: string[];
}

/**
 * Buduje aplikację desktop do katalogu wyjściowego.
 *
 * @param outputDirectory Katalog wyjściowy (tworzony, gdy nie istnieje).
 * @returns Lista utworzonych plików.
 * @throws Error Gdy pakowanie któregokolwiek wejścia się nie powiedzie; komunikat zawiera dziennik budowy.
 */
async function buildDesktop(outputDirectory: string = DEFAULT_OUTPUT): Promise<BuildResult> {
  mkdirSync(outputDirectory, { recursive: true });
  const targets = [
    { entry: join(SOURCES, "main", "main.ts"), name: "main.js", format: "esm", target: "node", external: ["electron"] },
    { entry: join(SOURCES, "main", "preload.ts"), name: "preload.cjs", format: "cjs", target: "node", external: ["electron"] },
    { entry: join(SOURCES, "renderer", "renderer.ts"), name: "renderer.js", format: "iife", target: "browser", external: [] as string[] },
  ] as const;
  const files: string[] = [];
  for (const item of targets) {
    const result = await Bun.build({
      entrypoints: [item.entry],
      format: item.format,
      target: item.target,
      external: [...item.external],
      outdir: outputDirectory,
      naming: item.name,
    });
    if (!result.success) throw new Error(`Budowa ${item.name} nie powiodła się: ${result.logs.map((log) => String(log)).join("; ")}`);
    files.push(join(outputDirectory, item.name));
  }
  for (const name of ["index.html", "renderer.css"]) {
    copyFileSync(join(SOURCES, "renderer", name), join(outputDirectory, name));
    files.push(join(outputDirectory, name));
  }
  return { outputDirectory, files };
}

if (import.meta.main) {
  const requested = process.argv[2];
  const result = await buildDesktop(requested === undefined ? DEFAULT_OUTPUT : resolve(requested));
  process.stdout.write(`${result.files.join("\n")}\n`);
}

export { buildDesktop };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
