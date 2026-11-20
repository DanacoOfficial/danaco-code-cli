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
import type { EnvSource } from "../core/index.ts";

const NEXUS_CATALOG = "/danaco-nexus/danaco-programs/catalog";
/** Ścieżka serwera programów wspólna z MCP (`DANACO_EXCHANGE_DIR`); nazwa katalogu nie jest nazwą narzędzia ani parametru. */
const DEFAULT_EXCHANGE = "/danaco-nexus/danaco-cache/system/programs-jobs";
/** Ścieżka logiczna katalogu danych katalogu programów, odczytywanych loaderem zasobów. */
const DATA_RESOURCES = "tools/native/programs/data";

type CardGate = "block" | "warn" | "off";

/**
 * Ustawienia grupy programów katalogu odczytane ze środowiska wywołania oraz obszaru sesji.
 * Obejmują adres serwera programów, tryb pracy (lokalny albo zdalny), położenie indeksu katalogu
 * i plików pomocniczych, parametry prezentacji wyników, kontrolę kart programów, limity Operatora
 * dla uruchomień oraz progi synchronizacji kopii katalogu.
 */
interface ProgramsSettings {
  nexus: string;
  remote: boolean;
  catalog: string;
  nexusCatalog: string;
  exchange: string;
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
 * Tryb pracy jest ustalany na podstawie zmiennej konfiguracji albo przez porównanie nazwy maszyny
 * z adresem serwera programów; w trybie zdalnym indeks katalogu wskazuje kopię w obszarze sesji.
 *
 * @param env Źródło zmiennych środowiskowych wywołania.
 * @param area Ścieżka obszaru grupy programów w katalogu sesji; w trybie zdalnym mieści kopię
 *   indeksu katalogu.
 * @returns Komplet ustawień grupy programów obowiązujących dla danego wywołania.
 */
function readProgramsSettings(env: EnvSource, area: string): ProgramsSettings {
  const nexus = env["DANACO_NEXUS_HOST"] || "danaco-nexus";
  const mode = (env["DANACO_PROGRAMS_MODE"] ?? "").toLowerCase() || (hostname() === nexus ? "local" : "remote");
  const remote = mode !== "local";
  return {
    nexus,
    remote,
    catalog: env["DANACO_CATALOG"] || (remote ? join(area, "catalog") : NEXUS_CATALOG),
    nexusCatalog: env["DANACO_TOOLS_PROGRAMS_NEXUS_CATALOG"] || NEXUS_CATALOG,
    exchange: env["DANACO_EXCHANGE_DIR"] || DEFAULT_EXCHANGE,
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

export { NEXUS_CATALOG, DATA_RESOURCES, readProgramsSettings };
export type { ProgramsSettings, CardGate };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
