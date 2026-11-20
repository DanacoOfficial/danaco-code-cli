// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi MemoryList, MemoryRead i MemoryWrite: wykaz magazynów i wpisów, odczyt, zapis z
// kontrolą wersji (konflikt), bramka uprawnień zapisu oraz brak magazynu.

import { expect, test } from "bun:test";
import { createMemoryListTool, createMemoryReadTool, createMemoryWriteTool, MEMORY_WRITE } from "../../../src/tools/memory/memory-tools.ts";
import type { MemoryBackend } from "../../../src/tools/memory/memory-tools.ts";
import { toolContext } from "../toolctx.ts";

const backend: MemoryBackend = {
  list: async (input) => input.store === undefined
    ? { outcome: "ok", stores: [{ id: "project", description: "Project memory", writable: true, index: "MEMORY.md" }] }
    : { outcome: "ok", storeKind: "project", entries: [{ path: "decisions/api.md", bytes: 128 }], remaining: 0 },
  read: async (input) => input.path === "decisions/api.md"
    ? { outcome: "ok", path: input.path, storeKind: "project", content: "treść wpisu", version: "7" }
    : { outcome: "not_found", path: input.path, message: "entry not found" },
  write: async (input) => input.ifVersion === "7"
    ? { outcome: "ok", path: input.path, version: "8", op: "updated", bytes: 10 }
    : { outcome: "conflict", path: input.path, currentVersion: "7", currentContent: "treść wpisu", message: "version conflict" },
};

test("MemoryList returns the stores when no store is given", async () => {
  const result = await createMemoryListTool({ backend }).run({}, toolContext());
  const data = result.data as Record<string, unknown>;
  expect((data["stores"] as unknown[]).length).toBe(1);
  expect(result.text).toContain("project");
});

test("MemoryList returns entries for a given store", async () => {
  const result = await createMemoryListTool({ backend }).run({ store: "project", path_prefix: "decisions/" }, toolContext());
  expect(result.text).toContain("decisions/api.md");
  expect((result.data as Record<string, unknown>)["outcome"]).toBe("ok");
});

test("MemoryRead returns content and version, and flags a missing entry as an error", async () => {
  const ok = await createMemoryReadTool({ backend }).run({ store: "project", path: "decisions/api.md" }, toolContext());
  expect((ok.data as Record<string, unknown>)["version"]).toBe("7");
  expect(ok.text).toBe("treść wpisu");
  const missing = await createMemoryReadTool({ backend }).run({ store: "project", path: "absent.md" }, toolContext());
  expect(missing.isError).toBe(true);
  expect((missing.data as Record<string, unknown>)["outcome"]).toBe("not_found");
});

test("MemoryWrite applies a matching version and reports a conflict otherwise", async () => {
  const ok = await createMemoryWriteTool({ backend }).run({ store: "project", path: "decisions/api.md", content: "x", if_version: "7" }, toolContext());
  expect((ok.data as Record<string, unknown>)["version"]).toBe("8");
  const conflict = await createMemoryWriteTool({ backend }).run({ store: "project", path: "decisions/api.md", content: "x", if_version: "3" }, toolContext());
  expect(conflict.isError).toBe(true);
  expect((conflict.data as Record<string, unknown>)["currentVersion"]).toBe("7");
});

test("MemoryWrite honours a permission denial and all tools require a backend", async () => {
  await expect(createMemoryWriteTool({ backend }).run({ store: "project", path: "a.md", content: "x", if_version: "" }, toolContext({ behavior: "deny", reason: "no writes" }))).rejects.toThrow(/no writes/);
  await expect(createMemoryReadTool().run({ store: "project", path: "a.md" }, toolContext())).rejects.toThrow(/not available/);
});

test("memory tool side effects and required fields match the contract", () => {
  expect(createMemoryListTool().sideEffects).toBe("read");
  expect(createMemoryReadTool().sideEffects).toBe("read");
  expect(createMemoryWriteTool().sideEffects).toBe("write");
  expect(createMemoryWriteTool().name).toBe(MEMORY_WRITE);
  expect(createMemoryWriteTool().inputSchema.required).toEqual(["store", "path", "content", "if_version"]);
});
