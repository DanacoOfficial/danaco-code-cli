// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: machine-id (sektor session Danaco Code).
// Odpowiedzialność: moduł wyznacza stabilny identyfikator komputera, niezależny od nazwy hosta.
//   Identyfikator pochodzi z jawnej zmiennej konfiguracji albo z pliku w katalogu danych produktu
//   wskazanym przez moduł platformy; plik jest tworzony przy pierwszym użyciu z losowej wartości
//   i od tej chwili pozostaje niezmienny, także po zmianie nazwy hosta, w kontenerze i na
//   świeżym komputerze. Gdy katalogu danych nie da się zapisać, moduł zwraca identyfikator
//   pochodny od nazwy hosta, który nie jest utrwalany.
// Zależności: funkcje systemu plików, nazwa komputera i generator losowych identyfikatorów ze
//   standardowej biblioteki środowiska uruchomieniowego oraz moduł neutralnych katalogów platformy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { envOptional } from "../config/env.ts";
import { dataHome } from "../config/platform.ts";
import type { PlatformInput } from "../config/platform.ts";

/** Nazwa zmiennej środowiskowej, która jawnie ustala identyfikator komputera. */
const MACHINE_ID_VARIABLE = "DANACO_MACHINE_ID";
/** Nazwa pliku identyfikatora komputera w katalogu danych produktu. */
const MACHINE_ID_FILE = "machine-id";
/** Dopuszczalny kształt identyfikatora: znaki bezpieczne w nazwie pliku i w rekordzie blokady. */
const MACHINE_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Wyznacza ścieżkę pliku identyfikatora komputera dla podanej platformy i środowiska.
 *
 * @param input Parametry platformy: system operacyjny, zmienne środowiska i katalog domowy.
 * @returns Bezwzględna ścieżka pliku identyfikatora w katalogu danych produktu.
 */
function machineIdPath(input: PlatformInput = {}): string {
  return join(dataHome(input), MACHINE_ID_FILE);
}

function readStored(path: string): string | undefined {
  try {
    const value = readFileSync(path, "utf8").trim();
    return MACHINE_ID_PATTERN.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Zapisuje nowy identyfikator wyłącznie wtedy, gdy plik jeszcze nie istnieje, dzięki czemu dwa
 * procesy startujące równocześnie zgadzają się co do jednej wartości.
 */
function createStored(path: string): string | undefined {
  const fresh = randomUUID();
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${fresh}\n`, { flag: "wx", mode: 0o600 });
    return fresh;
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code !== "EEXIST") return undefined;
    return readStored(path) ?? replaceStored(path, fresh);
  }
}

function replaceStored(path: string, value: string): string | undefined {
  try {
    writeFileSync(path, `${value}\n`, { mode: 0o600 });
    return value;
  } catch {
    return undefined;
  }
}

/**
 * Zwraca stabilny identyfikator komputera niezależny od nazwy hosta.
 *
 * Pierwszeństwo ma zmienna `DANACO_MACHINE_ID`, następnie plik w katalogu danych produktu, tworzony
 * przy pierwszym użyciu. Plik uszkodzony lub pusty jest zastępowany nową wartością.
 *
 * @param input Parametry platformy; domyślnie bieżący system operacyjny i środowisko procesu.
 * @returns Identyfikator komputera; przy niezapisywalnym katalogu danych wartość pochodna od nazwy
 *   hosta, nieutrwalana.
 */
function machineId(input: PlatformInput = {}): string {
  const env = input.env ?? process.env;
  const declared = envOptional(env, MACHINE_ID_VARIABLE);
  if (declared !== undefined && MACHINE_ID_PATTERN.test(declared)) return declared;
  const path = machineIdPath(input);
  const stored = readStored(path);
  if (stored !== undefined) return stored;
  const created = createStored(path);
  if (created !== undefined) return created;
  return `host-${hostname().replace(/[^A-Za-z0-9._-]/g, "-")}`.padEnd(8, "-").slice(0, 128);
}

export { MACHINE_ID_FILE, MACHINE_ID_VARIABLE, machineId, machineIdPath };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
