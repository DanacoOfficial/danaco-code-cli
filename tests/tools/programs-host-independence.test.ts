// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: programs-host-independence (testy niezależności narzędzi programów od hosta).
// Odpowiedzialność: testy sprawdzają, że ustawienia narzędzia programów, katalogu wzorców maszyn
//   wirtualnych i zasobów multimediów nie zakładają serwera Danaco: programy działają zawsze
//   lokalnie (bez ssh i rsync), a katalog programów wynika wyłącznie z jawnej zmiennej `DANACO_PROGRAMS_ROOT`;
//   katalog wyników ma neutralną nazwę.
// Zależności: moduł bun:test oraz testowane moduły ustawień narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { join } from "node:path";
import { programsAvailable } from "../../src/tools/native/programs/availability.ts";
import { DEFAULT_RESULTS_DIRECTORY, readProgramsSettings } from "../../src/tools/native/programs/settings.ts";
import { readCatalogSettings } from "../../src/tools/native/vm/local/settings.ts";

test("without a programs root the tool has no catalog, works locally and uses a neutral results directory", () => {
  const settings = readProgramsSettings({}, "/session/area");
  expect(settings.catalog).toBe("");
  expect(settings.resultsDirectory).toBe(DEFAULT_RESULTS_DIRECTORY);
  expect(Object.keys(settings).filter((name) => /nexus|remote|sync|exchange/i.test(name))).toEqual([]);
});

test("the programs tools are offered only when the user points to a catalog with a registry", () => {
  expect(programsAvailable({})).toBe(false);
  expect(programsAvailable({ DANACO_PROGRAMS_ROOT: "/nie/ma/takiego/katalogu" })).toBe(false);
});

test("the old programs host variable and the remote mode variable have no effect", () => {
  const settings = readProgramsSettings({ DANACO_NEXUS_HOST: "inny-host", DANACO_PROGRAMS_MODE: "remote" }, "/session/area");
  expect(settings).toEqual(readProgramsSettings({}, "/session/area"));
});

test("an explicit programs root and explicit variables define the catalog and the results directory", () => {
  expect(readProgramsSettings({ DANACO_PROGRAMS_ROOT: "/srv/programs" }, "/session/area").catalog).toBe(join("/srv/programs", "catalog"));
  const env = { DANACO_PROGRAMS_ROOT: "/srv/programs", DANACO_CATALOG: "/own/catalog", DANACO_PROGRAMS_RESULTS_DIR: "wyniki" };
  const settings = readProgramsSettings(env, "/session/area");
  expect(settings.catalog).toBe("/own/catalog");
  expect(settings.resultsDirectory).toBe("wyniki");
});

test("the machine pool catalog has no default location and takes the host only from its own variables", () => {
  const local = readCatalogSettings({});
  expect(local.CATALOG_DIR).toBe("");
  expect(local.CATALOG_HOST).toBe("");
  const configured = readCatalogSettings({ DANACO_PROGRAMS_ROOT: "/srv/programs", DANACO_CATALOG_HOST: "catalog-host" });
  expect(configured.CATALOG_DIR).toBe(join("/srv/programs", "catalog"));
  expect(configured.CATALOG_HOST).toBe("catalog-host");
  expect(readCatalogSettings({ DANACO_NEXUS_HOST: "programs-host" }).CATALOG_HOST).toBe("");
  expect(readCatalogSettings({ DANACO_VM_LOCAL_CATALOG_DIR: "/own", DANACO_VM_LOCAL_CATALOG_HOST: "own-host" })).toMatchObject({
    CATALOG_DIR: "/own",
    CATALOG_HOST: "own-host",
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
