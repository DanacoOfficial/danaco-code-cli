// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy dziennika zdarzeń: kolejność numerów sekwencji, zapis w pliku JSONL i magazyn w pamięci.

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AppendOnlyJournal, JsonlFileSink, openJournal } from "../../src/core/journal.ts";
import type { EnvelopedEvent } from "../../src/core/event.ts";

function event(seq: number, type = "t"): EnvelopedEvent {
  return { seq, logicalTs: seq, wallTs: seq * 10, sessionId: "s", type, payload: { seq } };
}

test("append requires an increasing seq and replay filters by range", () => {
  const journal = new AppendOnlyJournal();
  journal.append(event(1));
  journal.append(event(2));
  journal.append(event(3));
  expect(() => journal.append(event(3))).toThrow();
  expect(journal.lastSeq).toBe(3);
  expect(journal.replay(2).map((e) => e.seq)).toEqual([2, 3]);
  expect(journal.replay(1, 2).map((e) => e.seq)).toEqual([1, 2]);
  expect(journal.at(2)?.seq).toBe(2);
});

test("jsonl sink persists events and reloads them after reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-journal-"));
  const path = join(dir, "nested", "journal.jsonl");
  const first = new AppendOnlyJournal(new JsonlFileSink(path));
  first.append(event(1, "a"));
  first.append(event(2, "b"));
  await first.flush();
  const second = openJournal("jsonl", path);
  expect(await second.load()).toBe(2);
  expect(second.lastSeq).toBe(2);
  expect(second.replay().map((e) => e.type)).toEqual(["a", "b"]);
  await rm(dir, { recursive: true, force: true });
});

test("openJournal without a path falls back to the in-memory sink", async () => {
  const journal = openJournal("jsonl", "");
  journal.append(event(1));
  await journal.flush();
  expect(await journal.load()).toBe(0);
  expect(journal.size).toBe(1);
});
