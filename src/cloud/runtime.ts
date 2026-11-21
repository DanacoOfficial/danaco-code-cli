// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/runtime (sektor cloud Danaco Code).
// Odpowiedzialność: moduł przechowuje zależności trybów Danaco Environments i sterowania zdalnego dla
//   bieżącego procesu Code CLI: źródło zmiennych środowiska, katalog roboczy, wersję produktu, fabrykę
//   klienta bramy, fabrykę procesów sesji i odbiornik komunikatów. Polecenia ukośnikowe i tryby
//   uruchomienia pobierają zależności z tego modułu, a testy je podmieniają.
// Zależności: klient bramy oraz moduł cloud/process.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/env.ts";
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

/** Funkcja zwraca zależności bieżącego procesu; bez wcześniejszej konfiguracji buduje domyślne z `process.env`. */
function cloudRuntime(): CloudRuntime {
  current ??= defaultRuntime(process.env, process.cwd(), "0.0.0");
  return current;
}

/** Funkcja zeruje zależności bieżącego procesu; służy testom. */
function resetCloud(): void {
  current = undefined;
}

export { cloudRuntime, configureCloud, defaultRuntime, resetCloud };
export type { CloudRuntime };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
