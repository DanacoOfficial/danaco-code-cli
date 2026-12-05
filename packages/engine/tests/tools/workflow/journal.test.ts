// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/workflow/journal.test.ts
// Responsibility:   Testy journalu workflow: zapis na dysku i w pamięci, odczyt wpisów oraz stan wznowienia od pierwszego niezapisanego wywołania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileJournal, MemoryJournal, resumeState } from "@danaco-code-cli/engine/tools/workflow/journal.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-workflow-journal-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("the file journal records started, result and failed entries and reads them back", async () => {
  const journal = new FileJournal(join(root, "nested", "wf.jsonl"));
  await journal.appendStarted(1);
  await journal.appendResult(1, "agent-1", { value: "done" });
  await journal.appendStarted(2);
  await journal.appendFailed(2, "boom");
  const entries = await journal.completed();
  expect(entries.length).toBe(4);
  expect(entries[1]).toEqual({ call: 1, agentId: "agent-1", status: "completed", result: { value: "done" } });
  expect(entries[3]).toEqual({ call: 2, status: "failed", result: "boom" });
});

test("completed on a missing journal file returns an empty list", async () => {
  const journal = new FileJournal(join(root, "absent.jsonl"));
  expect(await journal.completed()).toEqual([]);
});

test("a failed append does not block later appends in the file journal", async () => {
  const blocker = join(root, "blocked");
  await Bun.write(blocker, "x");
  const journal = new FileJournal(join(blocker, "wf.jsonl"));
  await expect(journal.appendStarted(1)).rejects.toThrow();
  rmSync(blocker, { force: true });
  await journal.appendStarted(2);
  expect(await journal.completed()).toEqual([{ call: 2, status: "started" }]);
});

test("resumeState keeps the last outcome per call so a re-run starts at the first unwritten call", () => {
  const state = resumeState([
    { call: 1, status: "started" },
    { call: 1, agentId: "a", status: "completed", result: 11 },
    { call: 2, status: "started" },
    { call: 2, status: "failed", result: "lost" },
    { call: 3, agentId: "c", status: "completed", result: 33 },
    { call: 3, status: "failed", result: "later" },
  ]);
  expect(state.results.get(1)).toBe(11);
  expect(state.results.has(2)).toBe(false);
  expect(state.failed.has(2)).toBe(true);
  expect(state.results.has(3)).toBe(false);
  expect(state.failed.has(3)).toBe(true);
});

test("invalid journal lines are skipped and the memory journal mirrors the file journal", async () => {
  const path = join(root, "wf.jsonl");
  await Bun.write(path, 'not json\n{"call":1,"status":"started"}\n\n');
  const fromFile = await new FileJournal(path).completed();
  expect(fromFile).toEqual([{ call: 1, status: "started" }]);

  const memory = new MemoryJournal();
  await memory.appendStarted(1);
  await memory.appendResult(1, "agent-1", 7);
  const entries = await memory.completed();
  expect(resumeState(entries).results.get(1)).toBe(7);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
