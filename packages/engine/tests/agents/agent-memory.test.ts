// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/agent-memory.test.ts
// Responsibility:   Testy pamięci definicji: wyłączony magazyn, odrzucenie błędnego magazynu i ścieżki, zapis i odczyt w katalogu tymczasowym oraz brak pliku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentMemory, validatePath } from "@danaco-code-cli/engine/agents/agent-memory.ts";

const created: string[] = [];

function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "danaco-agent-memory-"));
  created.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

test("a store without a root is disabled for resolve, read and write", async () => {
  const store = createAgentMemory(undefined);
  expect(store.enabled()).toBe(false);
  expect(store.resolve({ store: "file", path: "x.md" })).toEqual({ ok: false, error: "disabled" });
  expect(await store.read({ store: "file", path: "x.md" })).toEqual({ ok: false, error: "disabled" });
  expect(await store.write({ store: "file", path: "x.md" }, "data")).toEqual({ ok: false, error: "disabled" });
});

test("an unknown store kind is rejected", () => {
  const store = createAgentMemory(makeRoot());
  expect(store.resolve({ store: "remote", path: "x.md" })).toEqual({ ok: false, error: "invalid_store" });
});

test("validatePath rejects absolute, traversal, control and denormalised paths", () => {
  expect(validatePath("").ok).toBe(false);
  expect(validatePath("/etc/passwd").ok).toBe(false);
  expect(validatePath("../escape.md").ok).toBe(false);
  expect(validatePath("a/./b.md").ok).toBe(false);
  expect(validatePath("bad\u0000.md").ok).toBe(false);
  expect(validatePath("cafe" + String.fromCodePoint(0x0301) + ".md").ok).toBe(false);
  expect(validatePath(Array.from({ length: 18 }, () => "a").join("/")).ok).toBe(false);
  expect(validatePath("notes/today.md")).toEqual({ ok: true, value: "notes/today.md" });
});

test("the store rejects a traversal path before touching the disk", async () => {
  const store = createAgentMemory(makeRoot());
  expect(await store.read({ store: "file", path: "../../secret" })).toEqual({ ok: false, error: "invalid_path" });
});

test("a written memory file can be read back", async () => {
  const store = createAgentMemory(makeRoot());
  const ref = { store: "file", path: "sub/notes.md" };
  expect(await store.write(ref, "remember this")).toEqual({ ok: true, value: undefined });
  expect(await store.read(ref)).toEqual({ ok: true, value: "remember this" });
});

test("reading an absent file reports not_found", async () => {
  const store = createAgentMemory(makeRoot());
  expect(await store.read({ store: "file", path: "ghost.md" })).toEqual({ ok: false, error: "not_found" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
