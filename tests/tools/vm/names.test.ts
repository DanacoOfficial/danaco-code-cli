// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy nazw podsystemu vm: nazwy narzędzi, kolejność pul i operacji oraz ustawienia grupy
// TOOLS_VM w schematach wejścia.

import { expect, test } from "bun:test";
import { buildName, OPERATIONS, POOLS, toolName } from "../../../src/tools/vm/names.ts";
import { buildVmTools, VM_TOOLS } from "../../../src/tools/vm/index.ts";
import { readVmSettings, TOOLS_VM } from "../../../src/tools/vm/config.ts";
import { groupNames } from "../../../src/config/index.ts";
import { makeRoot, makeRuntime, removeRoot } from "./support.ts";

/** Oczekiwane operacje każdej puli w kolejności katalogu. */
const EXPECTED: Record<string, string[]> = {
  windows: ["Info", "Status", "Start", "Stop", "Exec", "Upload", "Get", "Screenshot", "Input"],
  android: ["Info", "Status", "Start", "Stop", "Exec", "Upload", "Get", "Screenshot", "Input", "Install", "Run", "Ui", "Logcat"],
  linux: ["Info", "Status", "Start", "Stop", "Exec", "Upload", "Get"],
  "design-studio": ["Info", "Status", "Start", "Stop", "Exec", "Upload", "Get", "Screenshot", "Input", "Sheet", "Render", "Preview", "Profile"],
};
/** Przedrostek nazw narzędzi każdej puli. */
const PREFIX: Record<string, string> = { windows: "VmWindows", android: "VmAndroid", linux: "VmLinux", "design-studio": "VmDesignStudio" };

test("tool names are built in PascalCase from the Vm family, the pool and the operation", () => {
  expect(toolName("design-studio", "screenshot")).toBe("VmDesignStudioScreenshot");
  expect(toolName("windows", "info")).toBe("VmWindowsInfo");
  expect(buildName("Programs 3d")).toBe("Programs3d");
  expect(buildName("agent_start-now")).toBe("AgentStartNow");
});

test("the tool list has VmCatalog first and then every pool tool in catalog order, 43 in total", () => {
  const root = makeRoot();
  try {
    const names = buildVmTools(makeRuntime(root).env).map((tool) => tool.name);
    expect(names[0]).toBe("VmCatalog");
    expect(names).toHaveLength(43);
    let offset = 1;
    for (const pool of POOLS) {
      const expected = EXPECTED[pool]!.map((operation) => PREFIX[pool] + operation);
      expect(names.slice(offset, offset + expected.length)).toEqual(expected);
      expect(OPERATIONS[pool]).toHaveLength(expected.length);
      offset += expected.length;
    }
    expect(VM_TOOLS.map((tool) => tool.name)).toEqual(names);
  } finally {
    removeRoot(root);
  }
});

test("a pool without a screen has no Screenshot or Input tool", () => {
  const names = VM_TOOLS.map((tool) => tool.name);
  expect(names).not.toContain("VmLinuxScreenshot");
  expect(names).not.toContain("VmLinuxInput");
  expect(names).toContain("VmWindowsScreenshot");
});

test("descriptions follow the contract layout and reference tools of the same pool after build", () => {
  const tools = new Map(VM_TOOLS.map((tool) => [tool.name, tool]));
  for (const pool of POOLS) {
    for (const operation of EXPECTED[pool]!) {
      const description = tools.get(PREFIX[pool] + operation)!.description;
      expect(description).toMatch(/^[^\n]+\n\n# Instructions\n/);
      expect(description).not.toMatch(/danaco_[a-z_]+|danaco-vm-[a-z-]+/);
      expect(description).toMatch(/\n\n(Do NOT|NEVER) /);
    }
  }
  expect(tools.get("VmLinuxStatus")!.description).toContain("`VmLinuxStart`");
  expect(tools.get("VmWindowsExec")!.description).toContain("`VmWindowsInfo`");
  expect(tools.get("VmAndroidUi")!.description).toContain("`VmAndroidInput`");
  expect(tools.get("VmLinuxStart")!.description).toContain("include_skill=true");
  expect(tools.get("VmLinuxGet")!.description).not.toContain("include_skill=true");
});

test("titles carry the pool, annotations mark read-only and destructive tools, schemas forbid unknown fields", () => {
  const tools = new Map(VM_TOOLS.map((tool) => [tool.name, tool]));
  expect(tools.get("VmLinuxStart")!.title).toBe("Session start (linux)");
  expect(tools.get("VmLinuxInfo")!.annotations?.readOnlyHint).toBe(true);
  expect(tools.get("VmAndroidLogcat")!.annotations?.readOnlyHint).toBe(true);
  expect(tools.get("VmDesignStudioPreview")!.annotations?.readOnlyHint).toBe(true);
  expect(tools.get("VmLinuxStop")!.annotations?.destructiveHint).toBe(true);
  expect(tools.get("VmLinuxExec")!.annotations?.destructiveHint).toBe(true);
  expect(tools.get("VmLinuxUpload")!.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  for (const tool of VM_TOOLS) expect(tool.inputSchema.additionalProperties).toBe(false);
  expect(Object.keys(tools.get("VmCatalog")!.inputSchema.properties).sort()).toEqual(["include_skill", "pool"]);
  expect(tools.get("VmDesignStudioStart")!.inputSchema.required).toEqual(["profile", "project"]);
  expect(tools.get("VmWindowsExec")!.inputSchema.properties["desktop"]).toBeDefined();
  expect(tools.get("VmLinuxExec")!.inputSchema.properties["desktop"]).toBeUndefined();
  expect(tools.get("VmLinuxInfo")!.inputSchema.properties["job"]).toBeUndefined();
  expect(tools.get("VmDesignStudioStop")!.inputSchema.properties["profile"]).toBeDefined();
  expect(tools.get("VmDesignStudioRender")!.inputSchema.properties["fps"]?.description).toContain("Default none");
});

test("side effects mark read, write and exec operations for the permission gate", () => {
  const tools = new Map(VM_TOOLS.map((tool) => [tool.name, tool]));
  expect(tools.get("VmCatalog")!.sideEffects).toBe("read");
  expect(tools.get("VmLinuxStatus")!.sideEffects).toBe("read");
  expect(tools.get("VmLinuxUpload")!.sideEffects).toBe("write");
  expect(tools.get("VmWindowsScreenshot")!.sideEffects).toBe("write");
  expect(tools.get("VmLinuxExec")!.sideEffects).toBe("exec");
  expect(tools.get("VmDesignStudioRender")!.sideEffects).toBe("exec");
});

test("the TOOLS_VM group carries the defaults of the original and reads overrides from the environment", () => {
  expect(TOOLS_VM.head).toBe("DANACO_CODE_CLI_TOOLS_VM");
  expect(groupNames(TOOLS_VM)).toContain("DANACO_TOOLS_VM_RESULT_LIMIT");
  const defaults = readVmSettings({});
  expect(defaults.RESULT_LIMIT).toBe(10000);
  expect(defaults.IMAGE_LIMIT_BYTES).toBe(3_000_000);
  expect(defaults.SUMMARY_CHARS).toBe(160);
  expect(defaults.START_TIMEOUT_S).toBe(300);
  expect(defaults.EXEC_TIMEOUT_DEFAULT_S).toBe(1800);
  expect(defaults.CLIENT).toBe("danaco-vm");
  expect(defaults.CATALOG_DIR).toBeUndefined();
  expect(readVmSettings({ DANACO_TOOLS_VM_RESULT_LIMIT: "50" }).RESULT_LIMIT).toBe(50);
  const root = makeRoot();
  try {
    const tool = buildVmTools(makeRuntime(root, { DANACO_TOOLS_VM_PATHS_MAX: "7" }).env).find((item) => item.name === "VmLinuxGet")!;
    expect((tool.inputSchema.properties["paths"] as { maxItems?: number }).maxItems).toBe(7);
  } finally {
    removeRoot(root);
  }
});
