// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/integration/ci/env-example.test.ts
// Responsibility:   Test zgodności zmiennych środowiska z kodem: plik .env.example jest aktualny względem wykazu, wykaz obejmuje każdą zmienną grupy, a każda nazwa DANACO_* użyta w kodzie źródłowym należy do wykazu, do grup albo do nazw narzuconych przez dostawcę Code CLI.
// Dependencies:     bun:test, node:fs, node:path, moduły config/registry-data, config/group, config/vendor-variables, tools/config.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { memberName } from "@danaco-code-cli/config/group.ts";
import { REGISTRY_ENTRIES } from "@danaco-code-cli/config/registry-data.ts";
import { isVendorVariable } from "@danaco-code-cli/config/vendor-variables.ts";
import { firstSentence, renderEnvExample } from "../../../tools/config/env-example.ts";
import { loadAllGroups, repositoryRoot, sourceDirectories } from "../../../tools/config/load-groups.ts";

/** Wzorzec nazwy zmiennej użytej w kodzie jako pełny literał (bez nazw będących tylko przedrostkiem). */
const VARIABLE_NAME = /\bDANACO_[A-Z0-9_]*[A-Z0-9]\b/g;

/** Zamrożona lista nazw bez przedrostka produktu, których kod jeszcze używa (identyfikatory, zmienne przekazywane procesom potomnym i rodziny z dynamicznym przedrostkiem). Lista nie rośnie: nowa nazwa ma przedrostek DANACO_CODE_CLI_. */
const LEGACY_NAMES: readonly string[] = [
  "DANACO_AGENT",
  "DANACO_AGENTS",
  "DANACO_AGENT_NUMBER",
  "DANACO_ENGINE_TMPDIR",
  "DANACO_JOB",
  "DANACO_MCP_URL_MISSING",
  "DANACO_PLUGIN_ROOT",
  "DANACO_PREFIX",
  "DANACO_PROJECT_DIR",
  "DANACO_RUNTIME_AGENTS_WRITE_SCOPE",
  "DANACO_SERVER_NAME",
  "DANACO_SERVER_PREFIX",
  "DANACO_SERVICE",
  "DANACO_SESSION_NOTICE",
  "DANACO_SKILL_DIR",
  "DANACO_STDIN_END",
  "DANACO_TOOLS_AGENTS_REMOTE",
  "DANACO_TOOLS_CORE_CALL",
  "DANACO_TOOLS_CORE_CALL_ID",
  "DANACO_TOOLS_CORE_ISOLATION_PROGRAM",
  "DANACO_TOOLS_FILES_DELETE_MAX_ENTRIES",
  "DANACO_TOOLS_LSP_RENAME_MAX_FILES",
  "DANACO_TOOLS_MEDIA_ASSETS_DIR",
  "DANACO_TOOLS_MEDIA_MAX_FILE_MB",
  "DANACO_TOOLS_MEDIA_OCR_PAGE_TIMEOUT_S",
  "DANACO_TOOLS_MEDIA_VOICE_MAX_CHARS",
  "DANACO_TOOLS_SAFETY_PLAN_TTL_S",
  "DANACO_TOOLS_SESSION_ATTACH_MAX_BATCH",
  "DANACO_TOOLS_SESSION_ATTACH_MAX_BYTES",
  "DANACO_TOOLS_SESSION_ATTACH_MAX_FILES",
  "DANACO_TOOLS_SESSION_ATTACH_MAX_TOTAL_BYTES",
  "DANACO_TOOLS_SESSION_WORKSPACE_MAX_ROOTS",
  "DANACO_TOOLS_SUB_ASSIST_SUBCOR_MODE",
  "DANACO_TOOLS_SUB_ASSIST_SUBCOR_TRIGGER",
  "DANACO_TOOLS_TERMINAL_CHANGED_FILES",
  "DANACO_TOOLS_TERMINAL_ISOLATION",
  "DANACO_TOOLS_TERMINAL_NOTIFY",
  "DANACO_TOOLS_TERMINAL_PROGRESS_REGEX",
  "DANACO_TOOLS_VM_FORM_DEFAULT",
  "DANACO_TOOLS_VM_GUIDES_DIR",
  "DANACO_TOOLS_VM_INPUT_PAUSE_MAX_S",
  "DANACO_TOOLS_VM_MAX_TTL_MIN",
  "DANACO_VM_CLOUD_HEADER_MAX_BYTES",
  "DANACO_VM_CLOUD_TOKEN_FILE",
  "DANACO_VM_LOCAL_ANDROID_SYSTEM_IMAGE",
  "DANACO_VM_LOCAL_STUDIO_KINDS",
  "DANACO_VM_LOCAL_STUDIO_NETWORK",
  "DANACO_VM_LOCAL_STUDIO_RENDER_MAX_ACTIVE",
  "DANACO_VM_LOCAL_STUDIO_SLOTS",
  "DANACO_WORKFLOW",
  "DANACO_WORKSPACE_PRIMARY",
];

/** Czyta wiersze `NAZWA=` pliku wzoru. */
function exampleNames(): string[] {
  return readFileSync(join(repositoryRoot(), ".env.example"), "utf8")
    .split("\n")
    .filter((line) => /^[A-Z0-9_]+=$/.test(line))
    .map((line) => line.slice(0, -1));
}

test(".env.example is generated from the registry and is up to date", () => {
  expect(readFileSync(join(repositoryRoot(), ".env.example"), "utf8")).toBe(renderEnvExample(REGISTRY_ENTRIES));
});

test(".env.example lists every variable of the registry exactly once", () => {
  const names = exampleNames();
  expect(new Set(names).size).toBe(names.length);
  expect([...names].sort()).toEqual(REGISTRY_ENTRIES.map((entry) => entry.name).sort());
});

test("the registry carries every variable of every group", async () => {
  const registered = new Set(REGISTRY_ENTRIES.map((entry) => entry.name));
  const missing: string[] = [];
  for (const group of await loadAllGroups()) {
    for (const key of Object.keys(group.members)) {
      const name = memberName(group.group, key);
      if (!registered.has(name)) missing.push(name);
    }
  }
  expect(missing.sort()).toEqual([]);
});

/**
 * Zbiera nazwy `DANACO_*` użyte w kodzie źródłowym jako pełne literały (poza wykazem nazw dostawcy, wykazem zmiennych i generowanym kodem).
 *
 * @returns Odwzorowanie nazwy na pierwszy plik, w którym wystąpiła.
 */
function namesInSource(): Map<string, string> {
  const root = repositoryRoot();
  const found = new Map<string, string>();
  for (const directory of [...sourceDirectories(root), "tools"]) {
    const absolute = join(root, directory);
    for (const entry of readdirSync(absolute, { recursive: true })) {
      const relative = String(entry).replaceAll("\\", "/");
      if (!relative.endsWith(".ts") || relative.includes("generated/") || relative.endsWith("vendor-variables.ts") || relative.endsWith("registry-data.ts")) continue;
      for (const match of readFileSync(join(absolute, relative), "utf8").matchAll(VARIABLE_NAME)) {
        if (!found.has(match[0])) found.set(match[0], `${directory}/${relative}`);
      }
    }
  }
  return found;
}

test("every DANACO_CODE_CLI_ variable named in the source code belongs to the registry or to a group", async () => {
  const known = new Set(REGISTRY_ENTRIES.map((entry) => entry.name));
  for (const group of await loadAllGroups()) {
    known.add(group.head);
    for (const key of Object.keys(group.members)) known.add(memberName(group.group, key));
  }
  const unknown = [...namesInSource()].filter(([name]) => name.startsWith("DANACO_CODE_CLI_") && !known.has(name) && !isVendorVariable(name)).map(([name, file]) => `${file}: ${name}`);
  expect(unknown.sort()).toEqual([]);
});

test("names outside the product prefix are only the vendor names and the frozen list of names to migrate", () => {
  const outside = [...namesInSource().keys()].filter((name) => !name.startsWith("DANACO_CODE_CLI_") && !isVendorVariable(name)).sort();
  expect(outside).toEqual([...LEGACY_NAMES].sort());
});

test("no registry entry keeps a legacy name outside the vendor list", () => {
  const legacy = REGISTRY_ENTRIES.map((entry) => entry.name).filter((name) => !name.startsWith("DANACO_CODE_CLI_") && !isVendorVariable(name));
  expect(legacy).toEqual([]);
});

test("the description of a variable is cut to its first sentence", () => {
  expect(firstSentence("Pierwsze zdanie. Drugie zdanie.")).toBe("Pierwsze zdanie.");
  expect(firstSentence("Bez kropki na końcu")).toBe("Bez kropki na końcu");
  expect(firstSentence("a ".repeat(300)).length).toBeLessThanOrEqual(200);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
