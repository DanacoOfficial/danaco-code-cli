// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/support/isolate-config.ts
// Responsibility:   Przygotowanie środowiska każdego przebiegu testów: plik wczytywany przed testami wskazuje zmienną DANACO_CODE_CLI_CODE_CONFIG_DIR na świeży katalog tymczasowy, więc żaden test nie czyta ani nie zapisuje poświadczeń, ustawień i stanu w prawdziwym katalogu konfiguracji użytkownika. Katalog znika po zakończeniu przebiegu. Jawnie ustawiona zmienna ma pierwszeństwo.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Testy porównują teksty angielskie (język domyślny), więc LANG maszyny nie zmienia ich wyniku.
if (process.env["DANACO_CODE_CLI_LANGUAGE"] === undefined) process.env["DANACO_CODE_CLI_LANGUAGE"] = "en";

if (process.env["DANACO_CODE_CLI_CODE_CONFIG_DIR"] === undefined) {
  const directory = mkdtempSync(join(tmpdir(), "danaco-test-config-"));
  process.env["DANACO_CODE_CLI_CODE_CONFIG_DIR"] = directory;
  process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
}

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
