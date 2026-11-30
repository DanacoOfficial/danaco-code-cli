// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: config/programs-root (katalog programów wskazany przez użytkownika).
// Odpowiedzialność: moduł zwraca katalog programów, który użytkownik wskazuje jawnie zmienną
//   DANACO_PROGRAMS_ROOT. Code CLI nie zakłada żadnego katalogu domyślnego, więc bez tej zmiennej
//   wynikiem jest pusty napis, a narzędzia, które potrzebują katalogu programów, są wyłączone.
// Zależności: typ źródła zmiennych środowiska.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "./env.ts";

/** Stała zawiera nazwę zmiennej środowiska z katalogiem programów. */
const PROGRAMS_ROOT_VARIABLE = "DANACO_PROGRAMS_ROOT";

/** Funkcja zwraca katalog programów wskazany jawnie przez użytkownika albo pusty napis, gdy go nie wskazano. */
function programsRoot(env: EnvSource = process.env): string {
  return (env[PROGRAMS_ROOT_VARIABLE] ?? "").trim();
}

export { PROGRAMS_ROOT_VARIABLE, programsRoot };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
