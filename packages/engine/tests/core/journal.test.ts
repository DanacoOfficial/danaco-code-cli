// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/journal.test.ts
// Responsibility:   Testy dziennika zdarzeń: kolejność numerów sekwencji, zapis w pliku JSONL, wiersz urwany przez przerwanie procesu, prawa pliku i magazyn w pamięci.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { appendFile, chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AppendOnlyJournal, JsonlFileSink, openJournal } from "@danaco-code-cli/engine/core/journal.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";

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

test("the first append of a process closes a line cut by an interrupted write so the new event stays readable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-journal-"));
  const path = join(dir, "events.jsonl");
  await writeFile(path, JSON.stringify(event(1, "a")) + "\n", { mode: 0o600 });
  await appendFile(path, '{"seq":2,"type":"history.turn.begun","payl');
  const journal = openJournal("jsonl", path);
  expect(await journal.load()).toBe(1);
  journal.append(event(3, "after"));
  journal.append(event(4, "next"));
  await journal.flush();
  const lines = (await readFile(path, "utf8")).split("\n");
  const reopened = openJournal("jsonl", path);

  expect(lines.at(-1)).toBe("");
  expect(lines[1]).toBe('{"seq":2,"type":"history.turn.begun","payl');
  expect(await reopened.load()).toBe(3);
  expect(reopened.replay().map((e) => e.type)).toEqual(["a", "after", "next"]);
  await rm(dir, { recursive: true, force: true });
});

test("an existing journal written with wider permissions gets mode 0600 on the first access", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-journal-"));
  const path = join(dir, "events.jsonl");
  await writeFile(path, JSON.stringify(event(1, "a")) + "\n");
  await chmod(path, 0o644);
  const journal = openJournal("jsonl", path);
  await journal.load();
  journal.append(event(2, "b"));
  await journal.flush();

  expect((await stat(path)).mode & 0o777).toBe(0o600);
  await rm(dir, { recursive: true, force: true });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
