// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/programs-host-independence.test.ts
// Responsibility:   testy sprawdzają, że ustawienia narzędzia programów, katalogu wzorców maszyn wirtualnych i zasobów multimediów nie zakładają serwera Danaco: programy działają zawsze lokalnie (bez ssh i rsync), a katalog programów wynika wyłącznie z jawnej zmiennej `DANACO_CODE_CLI_PROGRAMS_ROOT`; katalog wyników ma neutralną nazwę.
// Dependencies:     moduł bun:test oraz testowane moduły ustawień narzędzi.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { join } from "node:path";
import { programsAvailable } from "@danaco-code-cli/engine/tools/native/programs/availability.ts";
import { DEFAULT_RESULTS_DIRECTORY, readProgramsSettings } from "@danaco-code-cli/engine/tools/native/programs/settings.ts";
import { readCatalogSettings } from "@danaco-code-cli/engine/tools/native/vm/local/settings.ts";

test("without a programs root the tool has no catalog, works locally and uses a neutral results directory", () => {
  const settings = readProgramsSettings({}, "/session/area");
  expect(settings.catalog).toBe("");
  expect(settings.resultsDirectory).toBe(DEFAULT_RESULTS_DIRECTORY);
  expect(Object.keys(settings).filter((name) => /nexus|remote|sync|exchange/i.test(name))).toEqual([]);
});

test("the programs tools are offered only when the user points to a catalog with a registry", () => {
  expect(programsAvailable({})).toBe(false);
  expect(programsAvailable({ DANACO_CODE_CLI_PROGRAMS_ROOT: "/nie/ma/takiego/katalogu" })).toBe(false);
});

test("the old programs host variable and the remote mode variable have no effect", () => {
  const settings = readProgramsSettings({ DANACO_NEXUS_HOST: "inny-host", DANACO_PROGRAMS_MODE: "remote" }, "/session/area");
  expect(settings).toEqual(readProgramsSettings({}, "/session/area"));
});

test("an explicit programs root and explicit variables define the catalog and the results directory", () => {
  expect(readProgramsSettings({ DANACO_CODE_CLI_PROGRAMS_ROOT: "/work/programs" }, "/session/area").catalog).toBe(join("/work/programs", "catalog"));
  const env = { DANACO_CODE_CLI_PROGRAMS_ROOT: "/work/programs", DANACO_CATALOG: "/own/catalog", DANACO_CODE_CLI_PROGRAMS_RESULTS_DIR: "wyniki" };
  const settings = readProgramsSettings(env, "/session/area");
  expect(settings.catalog).toBe("/own/catalog");
  expect(settings.resultsDirectory).toBe("wyniki");
});

test("the machine pool catalog has no default location and takes the host only from its own variables", () => {
  const local = readCatalogSettings({});
  expect(local.CATALOG_DIR).toBe("");
  expect(local.CATALOG_HOST).toBe("");
  const configured = readCatalogSettings({ DANACO_CODE_CLI_PROGRAMS_ROOT: "/work/programs", DANACO_CODE_CLI_CATALOG_HOST: "catalog-host" });
  expect(configured.CATALOG_DIR).toBe(join("/work/programs", "catalog"));
  expect(configured.CATALOG_HOST).toBe("catalog-host");
  expect(readCatalogSettings({ DANACO_NEXUS_HOST: "programs-host" }).CATALOG_HOST).toBe("");
  expect(readCatalogSettings({ DANACO_CODE_CLI_VM_LOCAL_CATALOG_DIR: "/own", DANACO_CODE_CLI_VM_LOCAL_CATALOG_HOST: "own-host" })).toMatchObject({
    CATALOG_DIR: "/own",
    CATALOG_HOST: "own-host",
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
