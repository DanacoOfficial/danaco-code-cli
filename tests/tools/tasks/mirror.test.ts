// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy kopii zadań w układzie katalogu zadań Code CLI: pliki zadań, numeracja,
// cudza treść pliku i katalog niezapisywalny.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TaskStore } from "../../../src/tools/tasks/store.ts";
import { ASSIGNEE } from "../../../src/tools/tasks/validation.ts";
import { cleanup, fixedClock, makeStore, tempDir } from "./support.ts";

/** Katalog tymczasowy bieżącego testu. */
let dir: string;
/** Katalog kopii Code CLI bieżącego testu. */
let native: string;
/** Magazyn zadań bieżącego testu. */
let store: TaskStore;

beforeEach(() => {
  dir = tempDir();
  native = join(dir, "native", "sess");
  store = makeStore(dir, fixedClock(), { native });
});
afterEach(() => cleanup(dir));

/** Wczytany plik JSON z katalogu kopii Code CLI. */
function read(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(native, name), "utf8"));
}

/** Tworzy zadanie w magazynie i zwraca jego numer. */
async function add(subject: string, fields: Record<string, unknown> = {}): Promise<string> {
  return (await store.create([{ subject, ...fields }])).created[0]!;
}

test("mirror files follow the Code CLI layout with blocked shown as pending and progress in metadata", async () => {
  await add("a", { description: "desc", activeForm: "Doing a", [ASSIGNEE]: "agent-1" });
  const b = await add("b", { blockedBy: ["1"], status: "blocked", metadata: { k: 1 }, progress: 40 });
  expect(read("1.json")).toEqual({ id: "1", subject: "a", description: "desc", activeForm: "Doing a", status: "pending", blocks: ["2"], blockedBy: [], [ASSIGNEE]: "agent-1" });
  const second = read(b + ".json");
  expect([second["status"], second["blockedBy"], second["metadata"]]).toEqual(["pending", ["1"], { k: 1, progress: 40, danacoStatus: "blocked" }]);
  expect(readFileSync(join(native, ".highwatermark"), "utf8")).toBe("2");
  expect(existsSync(join(native, ".lock"))).toBe(true);
});

test("status updates reach the mirror, cancelling and deleting remove the file and completing recreates it", async () => {
  const a = await add("a");
  await store.update([a], { status: "in_progress" });
  expect(read("1.json")["status"]).toBe("in_progress");
  await store.update([a], { status: "cancelled" });
  expect(existsSync(join(native, "1.json"))).toBe(false);
  await store.update([a], { status: "completed" });
  expect(read("1.json")["status"]).toBe("completed");
  await store.update([a], { status: "deleted" });
  expect(existsSync(join(native, "1.json"))).toBe(false);
});

test("a foreign file is not overwritten and the warning appears only for tasks changed now", async () => {
  await add("mine");
  writeFileSync(join(native, "1.json"), '{"id": "1", "subject": "foreign"}', "utf8");
  const outcome = await store.update(["1"], { priority: "high" });
  expect(read("1.json")["subject"]).toBe("foreign");
  expect(outcome.warnings.length).toBe(1);
  expect(outcome.warnings[0]).toContain("foreign content");
  expect((await store.update(["1"], { priority: "high" })).warnings).toEqual([]);
  const other = await store.create([{ subject: "other" }]);
  expect(other.warnings).toEqual([]);
  expect((await store.update([other.created[0]!], { priority: "high" })).warnings).toEqual([]);
  expect((await store.update(["1"], { priority: "urgent" })).warnings.length).toBe(1);
});

test("new numbers skip ids taken in the Code CLI directory via files and the highwatermark", async () => {
  mkdirSync(native, { recursive: true });
  writeFileSync(join(native, "7.json"), '{"id": "7", "subject": "foreign"}', "utf8");
  writeFileSync(join(native, ".highwatermark"), "9", "utf8");
  expect(await add("a")).toBe("10");
  expect(read("10.json")["subject"]).toBe("a");
  writeFileSync(join(native, ".highwatermark"), "14", "utf8");
  expect(await add("b")).toBe("15");
  expect(read("7.json")["subject"]).toBe("foreign");
});

test("an unwritable mirror directory gives a warning instead of a failure", async () => {
  const blocked = join(dir, "regular-file");
  writeFileSync(blocked, "x", "utf8");
  const broken = makeStore(dir, fixedClock(), { native: join(blocked, "sess") });
  const outcome = await broken.create([{ subject: "a" }]);
  expect(outcome.created).toEqual(["1"]);
  expect(outcome.warnings.length).toBeGreaterThan(0);
  expect(outcome.warnings[0]).toContain("mirror in the Code CLI store was not created");
});
