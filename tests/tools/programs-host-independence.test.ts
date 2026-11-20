// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: programs-host-independence (testy niezależności narzędzi programów od hosta).
// Odpowiedzialność: testy sprawdzają, że ustawienia narzędzia programów, katalogu wzorców maszyn
//   wirtualnych i zasobów multimediów nie zakładają serwera Danaco: bez hosta serwera programy działają
//   lokalnie (bez ssh i rsync), katalog programów wynika z `DANACO_PROGRAMS_ROOT` albo katalogu danych
//   produktu, a katalog wyników ma neutralną nazwę.
// Zależności: moduł bun:test oraz testowane moduły ustawień narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { join } from "node:path";
import { PROGRAMS_TOKEN, sourceOf } from "../../src/tools/native/media/assets/prepare.ts";
import { DEFAULT_RESULTS_DIRECTORY, readProgramsSettings } from "../../src/tools/native/programs/settings.ts";
import { readCatalogSettings } from "../../src/tools/native/vm/local/settings.ts";

const STANDALONE = { DANACO_PROFILE: "standalone", DANACO_DATA_ROOT: "/data/product", DANACO_STATE_ROOT: "/state/product" };

test("without a programs host the tool works locally, with no remote mode and a neutral results directory", () => {
  const settings = readProgramsSettings(STANDALONE, "/session/area");
  expect(settings.nexus).toBe("");
  expect(settings.remote).toBe(false);
  expect(settings.catalog).toBe(join("/data/product", "programs", "catalog"));
  expect(settings.nexusCatalog).toBe(join("/data/product", "programs", "catalog"));
  expect(settings.exchange).toBe(join("/state/product", "system", "programs-jobs"));
  expect(settings.resultsDirectory).toBe(DEFAULT_RESULTS_DIRECTORY);
});

test("an explicit remote mode without a configured host stays local", () => {
  expect(readProgramsSettings({ ...STANDALONE, DANACO_PROGRAMS_MODE: "remote" }, "/session/area").remote).toBe(false);
});

test("a configured host on another machine enables the remote mode with a catalog copy in the session area", () => {
  const env = { ...STANDALONE, DANACO_NEXUS_HOST: "programs-host.example", DANACO_PROGRAMS_ROOT: "/srv/programs" };
  const settings = readProgramsSettings(env, "/session/area");
  expect(settings.remote).toBe(true);
  expect(settings.nexus).toBe("programs-host.example");
  expect(settings.catalog).toBe(join("/session/area", "catalog"));
  expect(settings.nexusCatalog).toBe(join("/srv/programs", "catalog"));
});

test("explicit variables replace the defaults of the catalog, the exchange directory and the results directory", () => {
  const env = {
    ...STANDALONE,
    DANACO_CATALOG: "/own/catalog",
    DANACO_EXCHANGE_DIR: "/own/exchange",
    DANACO_PROGRAMS_RESULTS_DIR: "wyniki",
    DANACO_PROGRAMS_MODE: "local",
    DANACO_NEXUS_HOST: "programs-host.example",
  };
  const settings = readProgramsSettings(env, "/session/area");
  expect(settings.catalog).toBe("/own/catalog");
  expect(settings.exchange).toBe("/own/exchange");
  expect(settings.resultsDirectory).toBe("wyniki");
  expect(settings.remote).toBe(false);
});

test("the machine pool catalog defaults to the programs root and takes the host from the variables", () => {
  const local = readCatalogSettings(STANDALONE);
  expect(local.CATALOG_DIR).toBe(join("/data/product", "programs", "catalog"));
  expect(local.CATALOG_HOST).toBe("");
  const configured = readCatalogSettings({ ...STANDALONE, DANACO_PROGRAMS_ROOT: "/srv/programs", DANACO_CATALOG_HOST: "catalog-host" });
  expect(configured.CATALOG_DIR).toBe(join("/srv/programs", "catalog"));
  expect(configured.CATALOG_HOST).toBe("catalog-host");
  expect(readCatalogSettings({ ...STANDALONE, DANACO_NEXUS_HOST: "programs-host" }).CATALOG_HOST).toBe("programs-host");
  expect(readCatalogSettings({ ...STANDALONE, DANACO_VM_LOCAL_CATALOG_DIR: "/own", DANACO_VM_LOCAL_CATALOG_HOST: "own-host" })).toMatchObject({
    CATALOG_DIR: "/own",
    CATALOG_HOST: "own-host",
  });
});

test("the source of a media asset expands the programs root token", () => {
  const asset = { id: "a", group: "speech", file: "a.onnx", bytes: 1, sha256: "x", source: `${PROGRAMS_TOKEN}/models/a.onnx`, license: "MIT", build: "link" } as const;
  expect(sourceOf(asset, { DANACO_PROGRAMS_ROOT: "/srv/programs" })).toBe("/srv/programs/models/a.onnx");
  expect(sourceOf({ ...asset, source: "/usr/share/data.bin" }, { DANACO_PROGRAMS_ROOT: "/srv/programs" })).toBe("/usr/share/data.bin");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
