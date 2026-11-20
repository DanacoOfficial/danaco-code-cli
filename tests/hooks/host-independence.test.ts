// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: host-independence (testy niezależności hooków od serwera Danaco).
// Odpowiedzialność: testy sprawdzają, że guardy i moduły trybu pracy w profilu samodzielnym nie
//   zakładają serwera Danaco (chronią katalog konfiguracji produktu, degradują do braku wymogu przy
//   braku plików, wybierają katalogi użytkownika), a w profilu `server` zachowują wartości historyczne
//   i pozwalają je nadpisać zmiennymi `DANACO_*`.
// Zależności: moduł bun:test oraz testowane guardy i moduły trybu pracy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { expect, test } from "bun:test";
import { join } from "node:path";
import { loadProtected } from "../../src/hooks/danaco/guards/computer-access-guard.ts";
import { evaluate as evaluateConfig } from "../../src/hooks/danaco/guards/config-guard.ts";
import { evaluate as evaluateDelete, trashWrappers } from "../../src/hooks/danaco/guards/delete-guard.ts";
import { messages, mockSystem } from "./guards/guard-fixtures.ts";
import { defaultProductionPaths } from "../../src/hooks/danaco/work-mode/rules-files.ts";
import { programsPath } from "../../src/hooks/danaco/guards/host-slots.ts";
import { programsDirectory, patternsDirectory } from "../../src/hooks/danaco/gate/index.ts";

const STANDALONE = { DANACO_PROFILE: "standalone", DANACO_CONFIG_ROOT: "/config/product", DANACO_DATA_ROOT: "/data/product" };
const SERVER = { DANACO_PROFILE: "server" };

test("config guard protects the product configuration directory in the standalone profile", () => {
  const context = { messages, env: STANDALONE };
  const input = { file_path: "/config/product/rules/policy.md" };
  expect(evaluateConfig("Write", input, context, "/work")).not.toBeNull();
  expect(evaluateConfig("Write", { file_path: "/work/notes.md" }, context, "/work")).toBeNull();
  expect(evaluateConfig("Bash", { command: "echo x > /config/product/x.json" }, context, "/work")).not.toBeNull();
});

test("config guard protects the server configuration repositories only in the server profile", () => {
  const input = { file_path: "/danaco-host/danaco-config/rules.md" };
  expect(evaluateConfig("Write", input, { messages, env: SERVER }, "/work")).not.toBeNull();
  expect(evaluateConfig("Write", input, { messages, env: STANDALONE }, "/work")).toBeNull();
});

test("delete guard takes the trash wrappers from DANACO_TRASH_RM_PATHS and has none in the standalone profile", () => {
  expect([...trashWrappers(STANDALONE)]).toEqual([]);
  const env = { ...STANDALONE, DANACO_TRASH_RM_PATHS: "/opt/trash/rm,/opt/other/rm" };
  expect([...trashWrappers(env)]).toEqual(["/opt/trash/rm", "/opt/other/rm"]);
  expect(evaluateDelete("sudo /opt/trash/rm -rf /tmp/x", { messages, env })).toBeNull();
  expect(evaluateDelete("sudo /opt/trash/rm -rf /tmp/x", { messages, env: STANDALONE })).not.toBeNull();
});

test("computer access guard reads the nodes file from the variable and survives a missing file", () => {
  const files = { "/own/nodes.json": JSON.stringify({ urzadzenia_danaco_official: [{ adres: ["10.77.0.20/32"], alias_ssh: ["moj-komputer"] }] }) };
  const system = mockSystem(files);
  const deps = { env: { ...STANDALONE, DANACO_COMPUTER_NODES_FILE: "/own/nodes.json" }, system, stderr: () => {} };
  expect(loadProtected(deps).aliases.has("moj-komputer")).toBe(true);
  const missing = { env: STANDALONE, system: mockSystem({}), stderr: () => {} };
  expect(loadProtected(missing).aliases.has("moj-komputer")).toBe(false);
});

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
