// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/catalog-location.ts
// Responsibility:   Moduł catalog-location.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/catalog-location — położenie katalogu wzorców pul maszyn wirtualnych na hoście Code CLI.
 *
 * Odpowiedzialność: moduł wyznacza kolejne katalogi, w których może leżeć katalog wzorców (katalog z ustawienia,
 * katalog obok programu oraz katalog danych użytkownika), wyszukuje pierwszy z nich zawierający wykaz maszyn oraz
 * wyznacza dostępne transporty synchronizacji katalogu (https i rsync). Moduł nie zależy od backendów pul, dzięki czemu korzystają z niego zarówno katalog pul, jak i ocena zdolności
 * formy lokalnej.
 *
 * Zależności: moduł korzysta z operacji systemu plików, katalogu domowego i ścieżek oraz z typów źródła środowiska
 * i ustawień katalogu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { EnvSource } from "../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "./branches.ts";
import type { CatalogSettings } from "./local/settings.ts";

/** To nazwa pliku wykazu maszyn w katalogu wzorców. */
const VMS_FILE = "vms.json";
/** To nazwa podkatalogu katalogu wzorców obok programu oraz w katalogu danych użytkownika. */
const CATALOG_FOLDER = "catalog";

/**
 * To ustawienia drugiego transportu katalogu wzorców odczytywane z gałęzi `DANACO_VM_LOCAL_<NAZWA>`. Pole `CATALOG_URL`
 * zawiera adres https katalogu wzorców; pusta wartość wyłącza transport https.
 */
const CATALOG_TRANSPORT = {
  CATALOG_URL: "",
} as const;

/** To transport synchronizacji katalogu wzorców: pobieranie przez https albo kopiowanie programem rsync przez SSH. */
type CatalogTransport = "https" | "rsync";

/** To część ustawień pakietu potrzebna do wyznaczenia położenia i transportu katalogu wzorców. */
interface CatalogLocationSettings {
  catalog: Pick<CatalogSettings, "CATALOG_DIR" | "CATALOG_HOST" | "CATALOG_SYNC_PROGRAM">;
}

/**
 * Wyznacza kolejne katalogi, w których może leżeć katalog wzorców na hoście Code CLI: katalog z ustawienia
 * `CATALOG_DIR` (gdy niepusty), katalog obok programu oraz katalog danych użytkownika.
 *
 * @param settings Ustawienia pakietu.
 * @param env Źródło zmiennych środowiskowych.
 * @param executable Ścieżka programu Code CLI; domyślnie program bieżącego procesu.
 * @returns Lista katalogów kandydujących w kolejności pierwszeństwa, bez powtórzeń.
 */
function catalogCandidates(settings: CatalogLocationSettings, env: EnvSource, executable: string = process.execPath): string[] {
  const data = (env["XDG_DATA_HOME"] ?? "").trim() || join((env["HOME"] ?? "").trim() || homedir(), ".local", "share");
  const candidates = [settings.catalog.CATALOG_DIR, join(dirname(executable), CATALOG_FOLDER), join(data, "danaco-code", CATALOG_FOLDER)];
  return candidates.filter((path, index) => path !== "" && candidates.indexOf(path) === index);
}

/**
 * Wyszukuje katalog wzorców leżący na hoście Code CLI, czyli pierwszy katalog kandydujący zawierający wykaz maszyn.
 *
 * @param settings Ustawienia pakietu.
 * @param env Źródło zmiennych środowiskowych.
 * @param executable Ścieżka programu Code CLI; domyślnie program bieżącego procesu.
 * @returns Ścieżka katalogu albo wartość `undefined`, gdy żaden kandydat nie zawiera wykazu maszyn.
 */
function localCatalogDir(settings: CatalogLocationSettings, env: EnvSource, executable: string = process.execPath): string | undefined {
  return catalogCandidates(settings, env, executable).find((path) => existsSync(join(path, VMS_FILE)));
}

/**
 * Wyznacza transporty synchronizacji katalogu wzorców w kolejności prób, według dostępności: transport https jest
 * dostępny, gdy ustawiono adres `DANACO_CODE_CLI_VM_LOCAL_CATALOG_URL`, a transport rsync, gdy ustawiono host i katalog
 * źródłowy oraz program rsync znajduje się na ścieżce wyszukiwania.
 *
 * @param settings Ustawienia pakietu.
 * @param env Źródło zmiennych środowiskowych.
 * @returns Lista dostępnych transportów w kolejności prób; pusta, gdy żaden nie jest dostępny.
 */
function syncTransports(settings: CatalogLocationSettings, env: EnvSource): CatalogTransport[] {
  const catalog = settings.catalog;
  const transports: CatalogTransport[] = [];
  if (readBranch(env, LOCAL_PREFIX, CATALOG_TRANSPORT).CATALOG_URL.trim() !== "") transports.push("https");
  const program = Bun.which(catalog.CATALOG_SYNC_PROGRAM, { PATH: env["PATH"] ?? "" });
  if (catalog.CATALOG_HOST !== "" && catalog.CATALOG_DIR !== "" && program !== null) transports.push("rsync");
  return transports;
}

export { VMS_FILE, CATALOG_FOLDER, CATALOG_TRANSPORT, catalogCandidates, localCatalogDir, syncTransports };
export type { CatalogLocationSettings, CatalogTransport };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
