// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: availability (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł rozstrzyga, czy narzędzia natywne grupy programów katalogu są pokazywane
//   modelowi. Narzędzia są pokazywane wyłącznie wtedy, gdy rejestr programów leży w katalogu wskazanym
//   jawnie przez użytkownika zmienną DANACO_PROGRAMS_ROOT albo DANACO_CATALOG. W pozostałych
//   przypadkach model korzysta z programów Danaco przez wbudowane połączenie z serwerem MCP, a
//   narzędzia natywne grupy nie są rejestrowane.
// Zależności: ustawienia grupy programów katalogu, źródło zmiennych środowiskowych narzędzi
//   natywnych oraz standardowe funkcje systemu plików.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { EnvSource } from "../core/index.ts";
import { readProgramsSettings } from "./settings.ts";

/** Ta stała zawiera nazwę podkatalogu katalogu programów z rejestrem programów. */
const REGISTRY_SUBDIRECTORY = "registry";

/**
 * Funkcja rozstrzyga, czy narzędzia natywne grupy programów katalogu mają być pokazywane modelowi:
 * wyłącznie wtedy, gdy rejestr programów leży w katalogu wskazanym jawnie przez użytkownika.
 *
 * @param env Źródło zmiennych środowiskowych wywołania.
 * @returns Prawda, gdy narzędzia natywne grupy programów katalogu mają być pokazywane modelowi.
 */
function programsAvailable(env: EnvSource): boolean {
  const settings = readProgramsSettings(env, "");
  return settings.catalog !== "" && existsSync(join(settings.catalog, REGISTRY_SUBDIRECTORY));
}

export { programsAvailable };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
