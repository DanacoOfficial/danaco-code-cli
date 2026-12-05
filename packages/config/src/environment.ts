// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/src/environment.ts
// Responsibility:   Jedyne miejsce w repozytorium, które czyta środowisko procesu; reszta kodu dostaje źródło zmiennych jako parametr.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Źródło zmiennych środowiska: odwzorowanie nazwy na wartość tekstową albo `undefined`. */
type EnvSource = Record<string, string | undefined>;

/**
 * Zwraca środowisko bieżącego procesu.
 *
 * Funkcja jest jedynym odczytem środowiska procesu w produkcie; test `tests/integration/ci/environment-access.test.ts` pilnuje, że żaden
 * inny moduł nie sięga po środowisko procesu bezpośrednio.
 *
 * @returns Żywe odwzorowanie zmiennych środowiska bieżącego procesu.
 */
function processEnvironment(): EnvSource {
  return process.env;
}

export { processEnvironment };
export type { EnvSource };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
