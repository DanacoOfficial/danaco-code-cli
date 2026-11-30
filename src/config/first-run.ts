// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: first-run (sektor konfiguracji Danaco Code).
// Odpowiedzialność: moduł przygotowuje katalogi produktu przy pierwszym uruchomieniu na hoście:
//   katalog konfiguracji, danych, pamięci podręcznej i stanu, wyznaczone dla bieżącego systemu
//   operacyjnego przez moduł `platform`. Tworzenie katalogów jest idempotentne, nie zadaje
//   pytań i nie zgłasza wyjątków: niepowodzenie dotyczące jednego katalogu jest raportowane
//   w wyniku, a pozostałe katalogi są tworzone nadal.
// Zależności: moduł `platform` sektora konfiguracji oraz moduł `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, mkdirSync } from "node:fs";
import { resolvePlatformPaths } from "./platform.ts";
import type { PlatformInput } from "./platform.ts";

/** Uprawnienia katalogów produktu: dostęp wyłącznie dla konta użytkownika (na systemach POSIX). */
const DIRECTORY_MODE = 0o700;

/** Niepowodzenie utworzenia jednego katalogu: ścieżka oraz komunikat błędu systemu. */
interface DirectoryFailure {
  readonly path: string;
  readonly message: string;
}

/**
 * Wynik przygotowania katalogów. Pole `created` zawiera katalogi utworzone w tym wywołaniu,
 * pole `existing` katalogi, które istniały wcześniej, a pole `failed` katalogi, których nie
 * udało się utworzyć.
 */
interface EnsuredDirectories {
  readonly created: readonly string[];
  readonly existing: readonly string[];
  readonly failed: readonly DirectoryFailure[];
}

/**
 * Tworzy katalogi konfiguracji, danych, pamięci podręcznej i stanu produktu właściwe dla systemu
 * operacyjnego. Ścieżki nadrzędne są tworzone rekurencyjnie, a katalogi istniejące pozostają
 * niezmienione.
 *
 * @param input Opcje wyboru platformy, środowiska i katalogu domowego, jak w `resolvePlatformPaths`.
 * @returns Wykaz katalogów utworzonych, istniejących wcześniej oraz nieutworzonych z powodu błędu.
 */
function ensureProductDirectories(input: PlatformInput = {}): EnsuredDirectories {
  const paths = resolvePlatformPaths(input);
  const unique = [...new Set([paths.configHome, paths.dataHome, paths.cacheHome, paths.stateHome])];
  const created: string[] = [];
  const existing: string[] = [];
  const failed: DirectoryFailure[] = [];
  for (const path of unique) {
    if (existsSync(path)) {
      existing.push(path);
      continue;
    }
    try {
      mkdirSync(path, { recursive: true, mode: DIRECTORY_MODE });
      created.push(path);
    } catch (error) {
      failed.push({ path, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { created, existing, failed };
}

export { DIRECTORY_MODE, ensureProductDirectories };
export type { DirectoryFailure, EnsuredDirectories };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
