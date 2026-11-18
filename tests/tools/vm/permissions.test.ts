// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy bramki uprawnień narzędzi pul: odmowa, pytanie do operatora, zastąpienie wejścia
// i operacje odczytu bez pytania.

import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ToolRegistry } from "../../../src/tools/tool.ts";
import { callTool, installFakeVm, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot, textOf } from "./support.ts";
import type { Probe } from "./support.ts";

/** Katalog tymczasowy bieżącej próby. */
let root = "";
/** Zapis emisji i próśb do bramki bieżącej próby. */
let probe: Probe;
/** Rejestr narzędzi vm bieżącej próby. */
let registry: ToolRegistry;

beforeEach(() => {
  root = makeRoot();
  installFakeVm(root);
  probe = { emitted: [], requests: [] };
  registry = makeRegistry(makeRuntime(root));
});

afterEach(() => {
  removeRoot(root);
});

test("read operations do not ask the permission gate", async () => {
  const ctx = makeContext(root, probe, { behavior: "deny", reason: "no" });
  for (const [name, input] of [["VmLinuxStatus", { job: "j" }], ["VmLinuxInfo", {}], ["VmAndroidUi", { job: "j" }], ["VmAndroidLogcat", { job: "j" }], ["VmDesignStudioPreview", { job: "j" }], ["VmCatalog", {}]] as [string, Record<string, unknown>][]) {
    const result = await callTool(registry, name, input, ctx);
    expect(result.ok).toBe(true);
  }
  expect(probe.requests).toEqual([]);
});

test("exec and write operations ask the gate with the tool name, side effects, input and pool/job target", async () => {
  const ctx = makeContext(root, probe);
  await callTool(registry, "VmLinuxExec", { job: "j", command: "ls" }, ctx);
  await callTool(registry, "VmLinuxUpload", { job: "j", source_dir: root }, ctx);
  await callTool(registry, "VmWindowsScreenshot", {}, ctx);
  expect(probe.requests.map((request) => [request.tool, request.sideEffects, request.target])).toEqual([
    ["VmLinuxExec", "exec", "linux/j"],
    ["VmLinuxUpload", "write", "linux/j"],
    ["VmWindowsScreenshot", "write", "windows"],
  ]);
  expect(probe.requests[0]!.input).toEqual({ job: "j", command: "ls" });
  for (const [name, input, effect] of [["VmLinuxStart", { job: "j" }, "exec"], ["VmLinuxStop", { job: "j" }, "exec"], ["VmAndroidInstall", { job: "j", file: "a.apk" }, "exec"], ["VmDesignStudioSheet", { job: "j", state: true }, "write"], ["VmLinuxGet", { job: "j", paths: ["a"], target_dir: root }, "write"]] as [string, Record<string, unknown>, string][]) {
    probe.requests = [];
    await callTool(registry, name, input, ctx);
    expect(probe.requests.map((request) => String(request.sideEffects))).toEqual([effect]);
  }
});

test("a denied decision stops the call with permission_denied and the reason, without running the client or emitting events", async () => {
  const result = await callTool(registry, "VmLinuxStart", { job: "j" }, makeContext(root, probe, { behavior: "deny", reason: "operator said no" }));
  expect(!result.ok && result.error.code).toBe("permission_denied");
  expect(!result.ok && result.error.message).toBe("operator said no");
  expect(probe.emitted).toEqual([]);
});

test("an ask decision stops the call with permission_required", async () => {
  const result = await callTool(registry, "VmLinuxExec", { job: "j", command: "ls" }, makeContext(root, probe, { behavior: "ask" }));
  expect(!result.ok && result.error.code).toBe("permission_required");
  expect(!result.ok && result.error.message).toContain("VmLinuxExec");
});

test("an allow decision with updated input replaces the input passed to the handler", async () => {
  const result = await callTool(registry, "VmLinuxExec", { job: "j", command: "ls" }, makeContext(root, probe, { behavior: "allow", updatedInput: { job: "j", command: "pwd" } }));
  expect(textOf(result)).toBe("args: --zadanie j linux shell pwd");
});
