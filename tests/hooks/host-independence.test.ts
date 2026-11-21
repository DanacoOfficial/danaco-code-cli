// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: host-independence (testy niezależności hooków od serwera Danaco).
// Odpowiedzialność: testy sprawdzają, że moduły trybu pracy i bramki w profilu samodzielnym nie
//   zakładają serwera Danaco (wybierają katalogi użytkownika), a w profilu `server` zachowują
//   wartości historyczne i pozwalają je nadpisać zmiennymi `DANACO_*`.
// Zależności: moduł bun:test oraz testowane moduły trybu pracy i bramki.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { join } from "node:path";
import { defaultProductionPaths } from "../../src/hooks/danaco/work-mode/rules-files.ts";
import { programsPath } from "../../src/hooks/danaco/host-slots.ts";
import { programsDirectory, patternsDirectory } from "../../src/hooks/danaco/gate/index.ts";

const STANDALONE = { DANACO_PROFILE: "standalone", DANACO_CONFIG_ROOT: "/config/product", DANACO_DATA_ROOT: "/data/product" };
const SERVER = { DANACO_PROFILE: "server" };

test("production paths are empty in the standalone profile and can be listed explicitly", () => {
  expect(defaultProductionPaths(STANDALONE)).toEqual([]);
  expect(defaultProductionPaths({ ...STANDALONE, DANACO_PRODUCTION_PATHS: "/srv/releases/,/srv/prod/" })).toEqual(["/srv/releases/", "/srv/prod/"]);
  expect(defaultProductionPaths({ ...SERVER, DANACO_HOST_NEXUS_ROOT: "/srv/a" })).toContain("/srv/a/danaco-projects/*/releases/");
});

test("the programs catalog and the patterns gallery come from the programs root", () => {
  const env = { ...STANDALONE, DANACO_PROGRAMS_ROOT: "/srv/programs" };
  expect(programsPath("catalog", env)).toBe("/srv/programs/catalog");
  expect(patternsDirectory(undefined, env)).toBe("/srv/programs/assets/wzorce");
  expect(patternsDirectory("", env)).toBe("");
  expect(programsDirectory(undefined, undefined, "/home/user", env)).toBe(join("/home/user", ".cache", "danaco-programs", "katalog"));
  expect(programsDirectory("/own/catalog", undefined, "/home/user", env)).toBe("/own/catalog");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
