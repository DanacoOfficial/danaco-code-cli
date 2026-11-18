// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przydziału maszyn profilu: sekcja `vms` pliku przydziału, widoczne narzędzia i odmowa
// dla puli spoza przydziału.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowedPools, isAllowed } from "../../../src/tools/vm/zones.ts";
import { POOLS } from "../../../src/tools/vm/names.ts";
import { buildVmTools, visibleVmTools } from "../../../src/tools/vm/index.ts";
import { callTool, installFakeVm, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot, writeJson } from "./support.ts";
import type { Probe } from "./support.ts";

/** Katalog tymczasowy bieżącej próby. */
let root = "";
/** Zapis emisji i próśb do bramki bieżącej próby. */
let probe: Probe;

beforeEach(() => {
  root = makeRoot();
  installFakeVm(root);
  probe = { emitted: [], requests: [] };
});

afterEach(() => {
  removeRoot(root);
});

/** Zapisuje plik przydziału i zwraca jego ścieżkę. */
function assign(data: unknown): string {
  const path = join(root, "assignment.json");
  writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data), "utf8");
  return path;
}

test("without the assignment variable or without a vms section every pool is allowed", () => {
  expect(allowedPools({}, POOLS)).toEqual([...POOLS]);
  expect(allowedPools({ DANACO_ASSIGNMENT: assign({ all: true }) }, POOLS)).toEqual([...POOLS]);
  expect(allowedPools({ DANACO_ASSIGNMENT: assign({ vms: { all: true, zones: [] } }) }, POOLS)).toEqual([...POOLS]);
});

test("the zones list limits pools, a group name covers all its pools and the order of POOLS is kept", () => {
  const env = { DANACO_ASSIGNMENT: assign({ vms: { zones: ["LINUX "], all: false } }) };
  expect(allowedPools(env, POOLS)).toEqual(["linux"]);
  expect(isAllowed(env, "windows", POOLS)).toBe(false);
  const grouped = { DANACO_ASSIGNMENT: assign({ vms: { zones: ["design-studio", "windows"] } }) };
  expect(allowedPools(grouped, ["windows", "ds-graphics", "ds-3d", "linux"], { "design-studio": ["ds-graphics", "ds-3d"] })).toEqual(["windows", "ds-graphics", "ds-3d"]);
});

test("an unreadable or invalid assignment file closes every pool", () => {
  for (const data of ["{broken json", { vms: { zones: "linux" } }, { vms: [] }, { vms: { all: "yes" } }, "[1,2]"]) {
    expect(allowedPools({ DANACO_ASSIGNMENT: assign(data) }, POOLS)).toEqual([]);
  }
  expect(allowedPools({ DANACO_ASSIGNMENT: join(root, "missing.json") }, POOLS)).toEqual([]);
});

test("visible tools shrink to VmCatalog plus the assigned pools and follow assignment changes without a restart", () => {
  const path = assign({ vms: { zones: ["linux"], all: false } });
  const runtime = makeRuntime(root, { DANACO_ASSIGNMENT: path });
  const tools = buildVmTools(runtime.env);
  const names = visibleVmTools(runtime.env, tools).map((tool) => tool.name);
  expect(names[0]).toBe("VmCatalog");
  expect(names).toHaveLength(8);
  expect(names.slice(1).every((name) => name.startsWith("VmLinux"))).toBe(true);
  assign({ vms: { zones: ["windows", "linux"], all: false } });
  expect(visibleVmTools(runtime.env, tools).map((tool) => tool.name)).toContain("VmWindowsExec");
  assign("{broken");
  expect(visibleVmTools(runtime.env, tools).map((tool) => tool.name)).toEqual(["VmCatalog"]);
});

test("calling a pool outside the assignment is refused with forbidden, without running the client or emitting a preview event", async () => {
  const runtime = makeRuntime(root, { DANACO_ASSIGNMENT: assign({ vms: { zones: ["linux"], all: false } }) });
  const registry = makeRegistry(runtime);
  const refused = await callTool(registry, "VmWindowsStatus", { job: "j" }, makeContext(root, probe));
  expect(!refused.ok && refused.error.code).toBe("forbidden");
  expect(probe.emitted).toEqual([]);
  const allowed = await callTool(registry, "VmLinuxStatus", { job: "j" }, makeContext(root, probe));
  expect(allowed.ok && allowed.value.isError).toBe(false);
});

test("the catalog listing shows only assigned machines and details of a pool outside the assignment list the available ones", async () => {
  writeJson(join(root, "catalog", "vms.json"), {
    command: "danaco-vm", queue: ["nexus"], common_skill: "maszyny-wirtualne",
    vms: { windows: { system: "Windows 11", slots: 1, skill: "maszyna-windows", description: "Windows." }, linux: { system: "Debian 13", slots: 1, skill: "maszyna-linux", description: "Linux." } },
  });
  const runtime = makeRuntime(root, { DANACO_ASSIGNMENT: assign({ vms: { zones: ["linux"], all: false } }) });
  const registry = makeRegistry(runtime);
  const listing = await callTool(registry, "VmCatalog", {}, makeContext(root, probe));
  expect(listing.ok && listing.value.text).toContain("- linux —");
  expect(listing.ok && listing.value.text).not.toContain("windows");
  const details = await callTool(registry, "VmCatalog", { pool: "windows" }, makeContext(root, probe));
  expect(!details.ok && details.error.code).toBe("invalid_argument");
  expect(!details.ok && details.error.message).toContain("Available pools: linux");
});
