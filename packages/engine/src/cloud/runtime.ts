// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/runtime.ts
// Responsibility:   moduł przechowuje zależności trybów Danaco Environments i sterowania zdalnego dla bieżącego procesu Code CLI: źródło zmiennych środowiska, katalog roboczy, wersję produktu, fabrykę klienta bramy, fabrykę procesów sesji i odbiornik komunikatów. Polecenia ukośnikowe i tryby uruchomienia pobierają zależności z tego modułu, a testy je podmieniają.
// Dependencies:     klient bramy oraz moduł cloud/process.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { CodeApiClient } from "./client.ts";
import { spawnCodeCliSession } from "./process.ts";
import type { SessionProcessFactory } from "./process.ts";

/** Interfejs opisuje zależności trybów Danaco Environments i sterowania zdalnego w bieżącym procesie. */
interface CloudRuntime {
  env: EnvSource;
  cwd: string;
  version: string;
  createApi: () => CodeApiClient;
  factory: SessionProcessFactory;
  log: (line: string) => void;
}

/** Funkcja buduje domyślne zależności dla źródła zmiennych środowiska, katalogu roboczego i wersji produktu. */
function defaultRuntime(env: EnvSource, cwd: string, version: string): CloudRuntime {
  return {
    env,
    cwd,
    version,
    createApi: () => new CodeApiClient({ env, userAgent: `danaco-code/${version}` }),
    factory: spawnCodeCliSession,
    log: (line) => void process.stderr.write(`${line}\n`),
  };
}

let current: CloudRuntime | undefined;

/** Funkcja ustawia zależności bieżącego procesu; wywołuje ją punkt wejścia Code CLI albo test. */
function configureCloud(runtime: CloudRuntime): void {
  current = runtime;
}

/** Funkcja zwraca zależności bieżącego procesu; bez wcześniejszej konfiguracji buduje domyślne z `processEnvironment()`. */
function cloudRuntime(): CloudRuntime {
  current ??= defaultRuntime(processEnvironment(), process.cwd(), "0.0.0");
  return current;
}

/** Funkcja zeruje zależności bieżącego procesu; służy testom. */
function resetCloud(): void {
  current = undefined;
}

export { cloudRuntime, configureCloud, defaultRuntime, resetCloud };
export type { CloudRuntime };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
