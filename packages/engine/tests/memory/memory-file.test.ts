// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/memory-file.test.ts
// Responsibility:   Testy plików pamięci: frontmatter, indeks, ucinanie indeksu, walidacja wpisów i zapis atomowy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveMemoryConfig } from "@danaco-code-cli/engine/memory/keys.ts";
import { formatIndexEntry, memoryManifest, parseIndex, parseMemoryFile, readMemoryDirectory, removeMemoryEntry, saveMemoryEntry, serializeMemoryFile, truncateIndex, validateEntryContent, validateEntryPath, writeAtomic } from "@danaco-code-cli/engine/memory/memory-file.ts";

const config = resolveMemoryConfig({});

test("memory files round-trip through frontmatter and reject unknown types or missing frontmatter", () => {
  const text = serializeMemoryFile({ name: "Role", description: "who the user is", type: "user" }, "The user is a data scientist.");
  expect(text).toBe("---\nname: Role\ndescription: who the user is\nmetadata:\n  node_type: memory\n  type: user\n---\n\nThe user is a data scientist.\n");
  const parsed = parseMemoryFile("user_role.md", text);
  expect(parsed.ok && parsed.value.frontmatter).toEqual({ name: "Role", description: "who the user is", type: "user" });
  expect(parsed.ok && parsed.value.body.trim()).toBe("The user is a data scientist.");
  expect(parseMemoryFile("x.md", "no frontmatter").ok).toBe(false);
  expect(parseMemoryFile("x.md", "---\ntype: wizard\n---\nbody").ok).toBe(false);
});

test("index entries are formatted as single-line pointers, truncated to the limit and parsed back", () => {
  const line = formatIndexEntry({ title: "Role", file: "user_role.md", hook: "data scientist" }, config);
  expect(line).toBe("- [Role](user_role.md) — data scientist");
  expect(parseIndex(line + "\nnoise\n- [B](b.md)")).toEqual([{ title: "Role", file: "user_role.md", hook: "data scientist" }, { title: "B", file: "b.md", hook: "" }]);
  const long = formatIndexEntry({ title: "T", file: "f.md", hook: "h".repeat(500) }, config);
  expect(long.length).toBe(config.indexEntryMaxChars);
  expect(long.endsWith("…")).toBe(true);
});

test("the index is truncated by line count or byte count with a warning naming the cut", () => {
  const small = truncateIndex("- a\n- b\n", config, "MEMORY.md");
  expect(small).toEqual({ content: "- a\n- b", lineCount: 2, byteCount: 7, wasLineTruncated: false, wasByteTruncated: false });
  const manyLines = Array.from({ length: 205 }, (_, index) => `- line ${index + 1}`).join("\n");
  const byLines = truncateIndex(manyLines, config, "MEMORY.md");
  expect(byLines.wasLineTruncated).toBe(true);
  expect(byLines.content).toContain("5 of 205 lines were cut off, starting at line 201 (\"- line 201\")");
  expect(byLines.content).toContain("205 lines (limit: 200)");
  const byBytes = truncateIndex("- " + "x".repeat(30000), resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_INDEX_MAX_BYTES: "100" }), "MEMORY.md");
  expect(byBytes.wasByteTruncated).toBe(true);
  expect(byBytes.content).toContain("index entries are too long");
  expect(byBytes.content).toContain("everything after the first 100 characters of line 1 was cut off");
});

test("entry paths and contents are validated like the memory store of the prototype", () => {
  expect(validateEntryPath("notes/topic.md", config).ok).toBe(true);
  expect(validateEntryPath("../escape.md", config)).toEqual({ ok: false, error: "invalid_path" });
  expect(validateEntryPath("a//b.md", config).ok).toBe(false);
  expect(validateEntryPath("bad\u0007.md", config).ok).toBe(false);
  expect(validateEntryPath("é.md", config).ok).toBe(false);
  expect(validateEntryPath(Array.from({ length: 21 }, () => "d").join("/"), config).ok).toBe(false);
  expect(validateEntryContent("plain note", config).ok).toBe(true);
  expect(validateEntryContent("x".repeat(config.entryMaxBytes + 1), config)).toEqual({ ok: false, error: "content_too_large" });
});

test("saving an entry writes the topic file and appends a pointer to the index only once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-memory-"));
  const saved = await saveMemoryEntry(dir, "feedback_tests.md", { name: "Tests", description: "real database in tests", type: "feedback" }, "Do not mock the database.\n\n**Why:** prior incident.", config);
  expect(saved.ok).toBe(true);
  await saveMemoryEntry(dir, "feedback_tests.md", { name: "Tests", description: "real database in tests", type: "feedback" }, "Updated body.", config);
  const index = await readFile(join(dir, "MEMORY.md"), "utf8");
  expect(index.trim().split("\n")).toEqual(["- [Tests](feedback_tests.md) — real database in tests"]);
  const directory = await readMemoryDirectory(dir, config);
  expect(directory.index?.lineCount).toBe(1);
  expect(directory.files.map((file) => file.fileName)).toEqual(["feedback_tests.md"]);
  expect(directory.files[0]?.body.trim()).toBe("Updated body.");
  expect(await saveMemoryEntry(dir, "../x.md", { name: "x", description: "", type: "user" }, "b", config)).toEqual({ ok: false, error: "invalid_path" });
  expect((await readMemoryDirectory(join(dir, "missing"), config)).files).toEqual([]);
  await rm(dir, { recursive: true, force: true });
});

test("a failed atomic write leaves no temporary file behind", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-memory-"));
  try {
    await mkdir(join(dir, "target.md"));
    await expect(writeAtomic(join(dir, "target.md"), "text")).rejects.toThrow();
    expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("removing an entry deletes the topic file and only its pointer, and the manifest lists type, file, time and description", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-memory-"));
  try {
    await saveMemoryEntry(dir, "feedback_tests.md", { name: "Tests", description: "real database in tests", type: "feedback" }, "Use a real database.", config);
    await saveMemoryEntry(dir, "user_role.md", { name: "Role", description: "data scientist", type: "user" }, "The user is a data scientist.", config);
    const manifest = await memoryManifest(dir, config);
    expect(manifest.split("\n")).toHaveLength(2);
    expect(manifest).toMatch(/^- \[feedback\] feedback_tests\.md \(\d{4}-\d{2}-\d{2}T[\d:.]+Z\): real database in tests\n- \[user\] user_role\.md \(.+\): data scientist$/);
    expect(await removeMemoryEntry(dir, "feedback_tests.md", config)).toEqual({ ok: true, value: join(dir, "feedback_tests.md") });
    expect((await readdir(dir)).sort()).toEqual(["MEMORY.md", "user_role.md"]);
    expect(await readFile(join(dir, "MEMORY.md"), "utf8")).toBe("- [Role](user_role.md) — data scientist\n");
    expect(await removeMemoryEntry(dir, "../outside.md", config)).toEqual({ ok: false, error: "invalid_path" });
    expect(await memoryManifest(join(dir, "missing"), config)).toBe("");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
