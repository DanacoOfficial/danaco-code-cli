// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia VmCatalog: wykaz maszyn, szczegóły puli i grupy, skill maszyny, odnośniki,
// położenie katalogu programów i odświeżanie własnej kopii.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ToolRegistry, ToolResult } from "../../../src/tools/tool.ts";
import { catalogDir, isLocal } from "../../../src/tools/vm/catalog-dir.ts";
import type { CatalogLink } from "../../../src/tools/vm/catalog.ts";
import { STAMP_FILE, SYNC_STATE } from "../../../src/tools/vm/sync.ts";
import { callTool, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot, writeJson, writeSkill } from "./support.ts";
import type { Probe } from "./support.ts";

/** Próbne maszyny wykazu vms.json. */
const POOLS = {
  linux: { system: "Debian 13", slots: 2, skill: "linux-machine", description: "Linux.", wrapper: "maszyna-linux", resources: { cpu: "all", ram: "8G" }, permissions: "sudo", limits: { command_max_s: 7200, upload_max_mb: 100, results_max_mb: 200, program_max_mb: 50, reserve: 1 }, role_limits: { nexus: { slots_max: 2, session_max_s: 3600, idle_s: 90 }, agent: { slots_max: 1, session_max_s: 1800, idle_s: 61 } }, template: { header: "Debian", tools: "git, bash" } },
  "design-studio-graphics": { system: "Debian 13", slots: 1, skill: "vm-design-studio", profiles: ["gimp"], description: "Graphics.", kind: "graphics" },
  "design-studio-3d": { system: "Debian 13", slots: 1, skill: "vm-design-studio", profiles: ["blender"], description: "3D models." },
  "design-studio-video": { system: "Debian 13", slots: 1, skill: "vm-design-studio", profiles: ["kdenlive"], description: "Video." },
};
/** Próbne grupy pul wykazu vms.json. */
const GROUPS = { "design-studio": ["design-studio-graphics", "design-studio-3d", "design-studio-video"] };

/** Katalog tymczasowy bieżącej próby. */
let root = "";
/** Próbny katalog programów bieżącej próby. */
let catalog = "";
/** Zapis emisji i próśb do bramki bieżącej próby. */
let probe: Probe;
/** Rejestr narzędzi vm bieżącej próby. */
let registry: ToolRegistry;

beforeEach(() => {
  root = makeRoot();
  catalog = join(root, "catalog");
  probe = { emitted: [], requests: [] };
  writeJson(join(catalog, "vms.json"), { command: "danaco-vm", common_skill: "common-machines", queue: ["nexus", "agent"], vms: POOLS, groups: GROUPS });
  for (const name of ["linux-machine", "vm-design-studio", "common-machines"]) writeSkill(catalog, name);
  registry = makeRegistry(makeRuntime(root));
});

afterEach(() => {
  removeRoot(root);
});

/** Wywołuje VmCatalog i zwraca wynik powodzenia. */
async function call(input: Record<string, unknown>, reg: ToolRegistry = registry): Promise<ToolResult> {
  const result = await callTool(reg, "VmCatalog", input, makeContext(root, probe));
  if (!result.ok) throw new Error(result.error.code + ": " + result.error.message);
  return result.value;
}

/** Odnośniki z danych wyniku. */
function linksOf(result: ToolResult): CatalogLink[] {
  return (result.data as { links: CatalogLink[] }).links;
}

test("the listing names the rules, one line per machine, one line per group and a single vms link", async () => {
  const result = await call({});
  const text = result.text!;
  expect(text).toContain("command `danaco-vm <pool> <operation>`");
  expect(text).toContain("(nexus > agent)");
  expect(text).toContain("`VmCatalog`");
  expect(text).toContain("`ProgramsDescribe`");
  expect(text).toContain("skill `common-machines`");
  expect(text).toContain("Machines (2):");
  expect(text).toContain("- linux — Debian 13, 2 slots, skill `linux-machine`, wrapper `maszyna-linux`: Linux.");
  expect(text).toContain("- design-studio — Debian 13, pools: design-studio-graphics (profiles gimp); design-studio-3d (profiles blender); design-studio-video (profiles kdenlive), 1 slots each, skill `vm-design-studio`: Graphics.");
  expect(text).not.toContain("danaco_");
  expect(linksOf(result)).toEqual([{ uri: "danaco://programs/vms", description: "list of virtual machines", mimeType: "text/markdown", name: "vms" }]);
  expect(result.view.root.kind).toBe("markdown");
  expect(result.isError).toBeUndefined();
});

test("the listing omits ProgramsDescribe when the Programs program is disabled", async () => {
  const disabled = await call({}, makeRegistry(makeRuntime(root, { DANACO_CODE_CLI_TOOLS_PROGRAMS: "0" })));
  expect(disabled.text).not.toContain("ProgramsDescribe");
  expect(disabled.text).toContain("`VmCatalog` with field pool (skill included by default) — without it");
});

test("a missing or invalid vms.json gives the no-listing text and unknown pools list none", async () => {
  writeFileSync(join(catalog, "vms.json"), "{broken", "utf8");
  expect((await call({})).text).toBe("the catalog has no machine listing (vms.json) — pools are not described here");
  writeJson(join(catalog, "vms.json"), { vms: [] });
  expect((await call({})).text).toContain("no machine listing");
  const unknown = await callTool(registry, "VmCatalog", { pool: "linux" }, makeContext(root, probe));
  expect(!unknown.ok && unknown.error.message).toBe("machine „linux” does not exist. Available pools: none");
  writeJson(join(catalog, "vms.json"), { vms: {} });
  expect((await call({})).text).toContain("no machine listing");
});

test("include_skill without pool and an unknown pool are invalid arguments without links", async () => {
  const noPool = await callTool(registry, "VmCatalog", { include_skill: false }, makeContext(root, probe));
  expect(!noPool.ok && noPool.error.code).toBe("invalid_argument");
  expect(!noPool.ok && noPool.error.message).toBe("field include_skill works only together with field pool");
  const unknown = await callTool(registry, "VmCatalog", { pool: "nope" }, makeContext(root, probe));
  expect(!unknown.ok && unknown.error.code).toBe("invalid_argument");
  expect(!unknown.ok && unknown.error.message).toBe("machine „nope” does not exist. Available pools: linux, design-studio-graphics, design-studio-3d, design-studio-video, design-studio");
});

test("pool details list access, slots, resources, permissions, limits, roles and template, then the skill", async () => {
  const result = await call({ pool: " LINUX " });
  const text = result.text!;
  expect(text).toContain("Machine linux — Debian 13\nLinux.\n\nAccess (server accounts): `danaco-vm linux <operation>` or wrapper `maszyna-linux <operation>`. Operations and flow: skill `linux-machine`.");
  expect(text).toContain("Slots: 2 (each is a separate machine layered over the shared template; reserve: 1).");
  expect(text).toContain("Machine resources: CPU all, RAM up to 8G.");
  expect(text).toContain("Permissions inside the machine (administrator, ending at the machine boundary): sudo.");
  expect(text).toContain("Limits: command up to 2 h, upload up to 100 MB, results up to 200 MB, program (przeslij-program) up to 50 MB.");
  expect(text).toContain("- nexus: 2 slots, 1 h / 90 s");
  expect(text).toContain("- agent: 1 slots, 30 min / 61 s");
  expect(text).toContain("Programs in the template and gaps — Debian:\ngit, bash");
  expect(text).toContain("--- SKILL: " + join(catalog, "skills", "linux-machine", "SKILL.md") + " ---\n---\nname: linux-machine\n---\nMachine skill linux-machine.");
  expect(result.view.root.kind).toBe("markdown");
});

test("include_skill false drops the skill section and keeps the details as a prefix, links do not depend on it", async () => {
  const without = await call({ pool: "linux", include_skill: false });
  const withSkill = await call({ pool: "linux" });
  expect(without.text).not.toContain("SKILL:");
  expect(withSkill.text!.startsWith(without.text!)).toBe(true);
  expect(linksOf(without)).toEqual(linksOf(withSkill));
  expect(linksOf(without).map((link) => [link.uri, link.description])).toEqual([
    [pathToFileURL(join(catalog, "skills", "linux-machine", "SKILL.md")).href, "skill of pool linux"],
    [pathToFileURL(join(catalog, "skills", "common-machines", "SKILL.md")).href, "shared skill of virtual machines"],
    [pathToFileURL(join(catalog, "vms.json")).href, "pool definition"],
  ]);
});

test("a shared pool name lists every pool, then the first pool details, and links each skill once", async () => {
  const result = await call({ pool: "design-studio" });
  const text = result.text!;
  expect(text).toContain("Shared name `design-studio` covers pools:\n- design-studio-graphics: graphics, profiles gimp, 1 slots\n- design-studio-3d: Debian 13, profiles blender, 1 slots\n- design-studio-video: Debian 13, profiles kdenlive, 1 slots\n\nMachine design-studio-graphics — Debian 13");
  expect(text).toContain("Slots: 1 (each is one sandbox of one project; reserve: 0).");
  expect(text).toContain("Limits: command up to ?, upload up to ? MB, results up to ? MB.");
  expect(text).toContain("Machine resources: CPU undefined.");
  const uris = linksOf(result).map((link) => link.uri);
  expect(uris).toHaveLength(3);
  expect(new Set(uris).size).toBe(3);
  expect(uris[0]).toBe(pathToFileURL(join(catalog, "skills", "vm-design-studio", "SKILL.md")).href);
});

test("a missing skill file is reported in text and skipped in links", async () => {
  writeJson(join(catalog, "vms.json"), { vms: { linux: { system: "Debian 13", slots: 1, skill: "absent", description: "x" } } });
  const result = await call({ pool: "linux" });
  expect(result.text).toContain("(machine skill `absent` unavailable in the catalog)");
  expect(linksOf(result).map((link) => link.description)).toEqual(["pool definition"]);
});

test("a long skill is clipped to the remaining room and a long result is delivered with its full text in a file", async () => {
  writeSkill(catalog, "linux-machine", "L".repeat(5000));
  const clipped = await call({ pool: "linux" }, makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_RESULT_LIMIT: "3000", DANACO_TOOLS_VM_SKILL_MIN_ROOM: "1000" })));
  expect(clipped.text).toContain("characters of the skill; full text: " + join(catalog, "skills", "linux-machine", "SKILL.md"));
  expect(clipped.text).toContain("[… showing ");
  const delivered = await call({ pool: "linux", include_skill: false }, makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_RESULT_LIMIT: "200" })));
  const match = /\[… showing (\d+) of (\d+) characters; full text: (.+) \(read the file/.exec(delivered.text!);
  expect(match).not.toBeNull();
  expect(Number(match![1])).toBeLessThanOrEqual(200);
  expect(readFileSync(match![3]!, "utf8").length).toBe(Number(match![2]));
});

test("the catalog directory follows CATALOG_DIR, the local mode and the remote cache", () => {
  expect(catalogDir(makeRuntime(root))).toBe(catalog);
  const local = makeRuntime(root, { DANACO_TOOLS_VM_CATALOG_DIR: "", DANACO_TOOLS_VM_CATALOG_MODE: "local" });
  expect(isLocal(local)).toBe(true);
  expect(catalogDir(local)).toBe("/danaco-nexus/danaco-programs/catalog");
  const remote = makeRuntime(root, { DANACO_TOOLS_VM_CATALOG_DIR: "", DANACO_TOOLS_VM_CATALOG_MODE: "remote", XDG_CACHE_HOME: join(root, "xdg") });
  expect(catalogDir(remote)).toBe(join(root, "xdg", "danaco-programs", "catalog"));
  const home = makeRuntime(root, { DANACO_TOOLS_VM_CATALOG_DIR: "", DANACO_TOOLS_VM_CATALOG_MODE: "remote" });
  expect(catalogDir(home)).toBe(join(root, ".cache", "danaco-programs", "catalog"));
  const byHost = makeRuntime(root, { DANACO_TOOLS_VM_CATALOG_DIR: "", DANACO_TOOLS_VM_CATALOG_MODE: "", DANACO_TOOLS_VM_NEXUS_HOST: "no-such-host" });
  expect(isLocal(byHost)).toBe(false);
});

test("a remote catalog without the Programs program refreshes its own copy in the background after the gate allows it", async () => {
  mkdirSync(join(root, "bin"), { recursive: true });
  const script = "#!/bin/sh\nfor last; do :; done\nprintf '%s' '{\"vms\":{\"linux\":{\"system\":\"Debian 13\",\"slots\":2,\"skill\":\"s\",\"description\":\"d\"}}}' > \"${last}vms.json\"\n";
  writeFileSync(join(root, "bin", "rsync"), script, "utf8");
  chmodSync(join(root, "bin", "rsync"), 0o755);
  const remote = { DANACO_TOOLS_VM_CATALOG_DIR: "", DANACO_TOOLS_VM_CATALOG_MODE: "remote", XDG_CACHE_HOME: join(root, "xdg") };
  const copy = join(root, "xdg", "danaco-programs", "catalog");
  SYNC_STATE.failedAt = Number.NEGATIVE_INFINITY;
  const withPrograms = await callTool(makeRegistry(makeRuntime(root, remote)), "VmCatalog", {}, makeContext(root, probe));
  expect(withPrograms.ok && withPrograms.value.text).toContain("no machine listing");
  expect(probe.requests).toHaveLength(0);
  const standalone = makeRegistry(makeRuntime(root, { ...remote, DANACO_CODE_CLI_TOOLS_PROGRAMS: "0" }));
  await callTool(standalone, "VmCatalog", {}, makeContext(root, probe, { behavior: "deny", reason: "no" }));
  expect(probe.requests.map((request) => request.sideEffects)).toEqual(["network"]);
  expect(SYNC_STATE.pending).toBeUndefined();
  expect(existsSync(join(copy, STAMP_FILE))).toBe(false);
  SYNC_STATE.failedAt = Number.NEGATIVE_INFINITY;
  await callTool(standalone, "VmCatalog", {}, makeContext(root, probe));
  await SYNC_STATE.pending;
  expect(existsSync(join(copy, STAMP_FILE))).toBe(true);
  const listed = await callTool(standalone, "VmCatalog", {}, makeContext(root, probe));
  expect(listed.ok && listed.value.text).toContain("- linux — Debian 13, 2 slots");
  expect(probe.requests).toHaveLength(2);
});
