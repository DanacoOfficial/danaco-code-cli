// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: availability (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł rozstrzyga, czy narzędzia natywne grupy programów katalogu są pokazywane
//   modelowi. Narzędzia są pokazywane, gdy katalog programów leży na maszynie użytkownika albo gdy
//   skonfigurowano host serwera programów, z którym łączy się tryb ssh i rsync. W pozostałych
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
 * Rozstrzyga, czy narzędzia natywne grupy programów katalogu mają być pokazywane modelowi. Tryb ssh i
 * rsync pozostaje dostępny, gdy skonfigurowano host serwera programów; bez niego narzędzia są
 * pokazywane wyłącznie wtedy, gdy rejestr programów leży w katalogu na maszynie użytkownika.
 *
 * @param env Źródło zmiennych środowiskowych wywołania.
 * @returns Prawda, gdy narzędzia natywne grupy programów katalogu mają być pokazywane modelowi.
 */
function programsAvailable(env: EnvSource): boolean {
  const settings = readProgramsSettings(env, "");
  return settings.remote || existsSync(join(settings.catalog, REGISTRY_SUBDIRECTORY));
}

export { programsAvailable };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
