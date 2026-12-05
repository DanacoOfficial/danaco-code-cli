// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/src/programs-root.ts
// Responsibility:   moduł zwraca katalog programów, który użytkownik wskazuje jawnie zmienną DANACO_CODE_CLI_PROGRAMS_ROOT. Code CLI nie zakłada żadnego katalogu domyślnego, więc bez tej zmiennej wynikiem jest pusty napis, a narzędzia, które potrzebują katalogu programów, są wyłączone.
// Dependencies:     typ źródła zmiennych środowiska.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "./environment.ts";
import type { EnvSource } from "./env.ts";

/** Stała zawiera nazwę zmiennej środowiska z katalogiem programów. */
const PROGRAMS_ROOT_VARIABLE = "DANACO_CODE_CLI_PROGRAMS_ROOT";

/** Funkcja zwraca katalog programów wskazany jawnie przez użytkownika albo pusty napis, gdy go nie wskazano. */
function programsRoot(env: EnvSource = processEnvironment()): string {
  return (env[PROGRAMS_ROOT_VARIABLE] ?? "").trim();
}

export { PROGRAMS_ROOT_VARIABLE, programsRoot };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
