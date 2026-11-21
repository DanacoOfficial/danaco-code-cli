// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przygotowanie środowiska każdego przebiegu testów: plik wczytywany przed testami wskazuje zmienną
// DANACO_CODE_CONFIG_DIR na świeży katalog tymczasowy, więc żaden test nie czyta ani nie zapisuje
// poświadczeń, ustawień i stanu w prawdziwym katalogu konfiguracji użytkownika. Katalog znika po
// zakończeniu przebiegu. Jawnie ustawiona zmienna ma pierwszeństwo.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.env["DANACO_CODE_CONFIG_DIR"] === undefined) {
  const directory = mkdtempSync(join(tmpdir(), "danaco-test-config-"));
  process.env["DANACO_CODE_CONFIG_DIR"] = directory;
  process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
}

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
