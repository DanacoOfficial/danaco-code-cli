// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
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

import { hostname } from "node:os";
import { join } from "node:path";
import { programsRoot, systemStatePath } from "../../../hooks/danaco/host-slots.ts";
import type { EnvSource } from "../core/index.ts";

/** Stała dotyczy: podkatalog katalogu programów z indeksem programów i kartami. */
const CATALOG_SUBDIRECTORY = "catalog";
/** Podkatalog wymiany zadań we wspólnym katalogu stanu (`DANACO_EXCHANGE_DIR`); nie jest nazwą narzędzia ani parametru. */
const EXCHANGE_SUBDIRECTORY = "programs-jobs";
/** Stała dotyczy: neutralna nazwa katalogu wyników uruchomień względem katalogu roboczego (`DANACO_PROGRAMS_RESULTS_DIR`). */
const DEFAULT_RESULTS_DIRECTORY = "program-results";
/** Stała dotyczy: ścieżka logiczna katalogu danych katalogu programów, odczytywanych loaderem zasobów. */
const DATA_RESOURCES = "tools/native/programs/data";

type CardGate = "block" | "warn" | "off";

/**
 * Typ dotyczy: ustawienia grupy programów katalogu odczytane ze środowiska wywołania oraz obszaru sesji.
 * Obejmują adres serwera programów, tryb pracy (lokalny albo zdalny), położenie indeksu katalogu
 * i plików pomocniczych, parametry prezentacji wyników, kontrolę kart programów, limity Operatora
 * dla uruchomień oraz progi synchronizacji kopii katalogu.
 */
interface ProgramsSettings {
  /** Nazwa hosta serwera programów; pusta, gdy host nie jest skonfigurowany (tryb lokalny). */
  nexus: string;
  remote: boolean;
  catalog: string;
  nexusCatalog: string;
  exchange: string;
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
  syncIntervalMs: number;
  syncRetryMs: number;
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
 * Odczytuje ustawienia grupy programów katalogu ze zmiennych środowiskowych oraz obszaru sesji.
 * Tryb zdalny wymaga skonfigurowanego hosta serwera programów (`DANACO_NEXUS_HOST`): bez hosta, czyli
 * w profilu samodzielnym, programy działają lokalnie i nie powstaje żadne połączenie ssh ani rsync.
 * Tryb ustala zmienna konfiguracji albo porównanie nazwy maszyny z hostem serwera programów; w trybie
 * zdalnym indeks katalogu wskazuje kopię w obszarze sesji.
 *
 * @param env Źródło zmiennych środowiskowych wywołania.
 * @param area Ścieżka obszaru grupy programów w katalogu sesji; w trybie zdalnym mieści kopię
 *   Funkcja dotyczy: indeksu katalogu.
 * @returns Komplet ustawień grupy programów obowiązujących dla danego wywołania.
 */
function readProgramsSettings(env: EnvSource, area: string): ProgramsSettings {
  const nexus = env["DANACO_NEXUS_HOST"] || "";
  const mode = (env["DANACO_PROGRAMS_MODE"] ?? "").toLowerCase() || (hostname() === nexus ? "local" : "remote");
  const remote = nexus !== "" && mode !== "local";
  const localCatalog = join(programsRoot(env), CATALOG_SUBDIRECTORY);
  return {
    nexus,
    remote,
    catalog: env["DANACO_CATALOG"] || (remote ? join(area, "catalog") : localCatalog),
    nexusCatalog: env["DANACO_TOOLS_PROGRAMS_NEXUS_CATALOG"] || localCatalog,
    exchange: env["DANACO_EXCHANGE_DIR"] || systemStatePath(EXCHANGE_SUBDIRECTORY, env),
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
    syncIntervalMs: numberSetting(env, "SYNC_INTERVAL_S", 600, 0) * 1000,
    syncRetryMs: numberSetting(env, "SYNC_RETRY_S", 180, 0) * 1000,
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
