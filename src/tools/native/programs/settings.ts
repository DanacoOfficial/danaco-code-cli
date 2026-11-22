// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: settings (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł odczytuje konfigurację grupy programów katalogu ze zmiennych
//   środowiskowych wywołania oraz obszaru sesji. Ustala tryb pracy lokalny albo zdalny, położenie
//   indeksu katalogu i katalogu wymiany zadań, limity Operatora dla uruchomień oraz progi
//   synchronizacji kopii katalogu.
// Zależności: interfejs źródła zmiennych środowiskowych z sektora współdzielonego oraz standardowe
//   funkcje systemu plików i informacji o maszynie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { join } from "node:path";
import type { EnvSource } from "../core/index.ts";

/** Stała dotyczy: podkatalog katalogu programów z indeksem programów i kartami. */
const CATALOG_SUBDIRECTORY = "catalog";
/** Stała dotyczy: neutralna nazwa katalogu wyników uruchomień względem katalogu roboczego (`DANACO_PROGRAMS_RESULTS_DIR`). */
const DEFAULT_RESULTS_DIRECTORY = "program-results";
/** Stała dotyczy: ścieżka logiczna katalogu danych katalogu programów, odczytywanych loaderem zasobów. */
const DATA_RESOURCES = "tools/native/programs/data";

type CardGate = "block" | "warn" | "off";

/**
 * Typ dotyczy: ustawienia grupy programów katalogu odczytane ze środowiska wywołania. Obejmują położenie
 * indeksu katalogu programów wskazanego jawnie przez użytkownika, parametry prezentacji wyników, kontrolę
 * kart programów oraz limity Operatora dla uruchomień.
 */
interface ProgramsSettings {
  catalog: string;
  /** Pole dotyczy: katalog wyników uruchomień: ścieżka bezwzględna albo względna wobec katalogu roboczego. */
  resultsDirectory: string;
  assignmentFile: string;
  /** Plik podkategorii wskazany przez operatora; pusta wartość oznacza zasób dołączony do programu. */
  subcategoriesFile: string;
  lineChars: number;
  runParallel: number;
  cardGate: CardGate;
  login: boolean;
  /** Limity Operatora dla `ProgramsRun`; 0 oznacza brak limitu. */
  maxMemMb: number;
  maxCpuS: number;
  nice: number;
}

function numberSetting(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const value = Number(env["DANACO_TOOLS_PROGRAMS_" + name] ?? "");
  return Number.isFinite(value) && value >= minimum && env["DANACO_TOOLS_PROGRAMS_" + name] !== "" ? Math.floor(value) : fallback;
}

function cardGate(env: EnvSource): CardGate {
  const value = (env["DANACO_TOOLS_PROGRAMS_CARD_GATE"] ?? "").toLowerCase();
  return value === "warn" || value === "off" ? value : "block";
}

/**
 * Funkcja odczytuje ustawienia grupy programów katalogu ze zmiennych środowiskowych. Katalog programów
 * wskazuje jawnie użytkownik zmienną DANACO_PROGRAMS_ROOT albo DANACO_CATALOG; bez nich indeks katalogu jest
 * pusty, a narzędzia natywne grupy nie są pokazywane modelowi. Programy zawsze działają lokalnie.
 *
 * @param env Źródło zmiennych środowiskowych wywołania.
 * @param area Ścieżka obszaru grupy programów w katalogu sesji; parametr zachowuje zgodność wywołań.
 * @returns Komplet ustawień grupy programów obowiązujących dla danego wywołania.
 */
function readProgramsSettings(env: EnvSource, area: string): ProgramsSettings {
  const root = env["DANACO_PROGRAMS_ROOT"] ?? "";
  return {
    catalog: env["DANACO_CATALOG"] || (root === "" ? "" : join(root, CATALOG_SUBDIRECTORY)),
    resultsDirectory: env["DANACO_PROGRAMS_RESULTS_DIR"] || DEFAULT_RESULTS_DIRECTORY,
    assignmentFile: env["DANACO_ASSIGNMENT"] ?? "",
    subcategoriesFile: env["DANACO_TOOLS_PROGRAMS_SUBCATEGORIES_FILE"] ?? "",
    lineChars: numberSetting(env, "LINE_CHARS", 90, 20),
    runParallel: numberSetting(env, "RUN_PARALLEL", 1, 1),
    cardGate: cardGate(env),
    login: (env["DANACO_TOOLS_PROGRAMS_RUN_LOGIN"] ?? "1") !== "0",
    maxMemMb: numberSetting(env, "RUN_MAX_MEM_MB", 0, 0),
    maxCpuS: numberSetting(env, "RUN_MAX_CPU_S", 0, 0),
    nice: Math.min(19, numberSetting(env, "RUN_NICE", 0, 0)),
  };
}

export { CATALOG_SUBDIRECTORY, DEFAULT_RESULTS_DIRECTORY, DATA_RESOURCES, readProgramsSettings };
export type { ProgramsSettings, CardGate };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
