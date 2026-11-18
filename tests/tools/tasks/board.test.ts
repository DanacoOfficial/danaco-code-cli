// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zapisu tablicy tasks.md: plik w katalogu sesji, kopia w katalogu ze zmiennej
// DANACO_SESSION, przełącznik BOARD_SYNC i ostrzeżenia przy nieudanym zapisie.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownsSessionDir, sessionCopyPath, writableSessionDir, writeBoard } from "../../../src/tools/tasks/board.ts";
import type { StoreState } from "../../../src/tools/tasks/graph.ts";
import { cleanup, makeContext, settings, tempDir } from "./support.ts";

/** Katalog tymczasowy bieżącego testu. */
let dir: string;
beforeEach(() => {
  dir = tempDir();
});
afterEach(() => cleanup(dir));

/** Stan magazynu z jednym zadaniem zakończonym. */
function state(): StoreState {
  return { version: 1, rev: 2, next_id: 2, native: {}, tasks: { "1": { id: "1", subject: "Task in session directory", description: "", status: "completed", priority: "normal", tags: [], blockedBy: [], rev: 2, grev: 2, created_at: "2026-10-26T00:00:00Z", updated_at: "2026-10-26T00:00:00Z", history: [] } } };
}

test("the board is written to the session directory and copied to an existing DANACO_SESSION directory", () => {
  const ctx = makeContext(dir);
  const target = join(dir, "danaco-session");
  mkdirSync(target);
  expect(writeBoard(makeContext(dir, { env: { DANACO_SESSION: target } }), settings(), state())).toEqual([]);
  const primary = readFileSync(join(ctx.session.dir, "tasks.md"), "utf8");
  expect(readFileSync(join(target, "tasks.md"), "utf8")).toBe(primary);
  expect(primary).toContain("~~Task in session directory~~");
  expect(primary.split("\n")[0]).toBe("# Session tasks sess-tasks");
});

test("no copy is written when the variable is missing or points to a missing directory or to the session directory", () => {
  const ctx = makeContext(dir);
  const missing = join(dir, "missing-dir");
  writeBoard(makeContext(dir, { env: { DANACO_SESSION: missing } }), settings(), state());
  expect(existsSync(missing)).toBe(false);
  expect(existsSync(join(ctx.session.dir, "tasks.md"))).toBe(true);
  expect(sessionCopyPath(join(ctx.session.dir, "tasks.md"), ctx.session.id, {})).toBeUndefined();
  expect(sessionCopyPath(join(ctx.session.dir, "tasks.md"), ctx.session.id, { DANACO_SESSION: ctx.session.dir })).toBeUndefined();
});

test("BOARD_SYNC off disables both writes and a failed copy gives a warning while the primary board stays", () => {
  const ctx = makeContext(dir);
  const target = join(dir, "danaco-session");
  mkdirSync(target);
  expect(writeBoard(makeContext(dir, { env: { DANACO_SESSION: target } }), settings({ DANACO_TOOLS_TASKS_BOARD_SYNC: "0" }), state())).toEqual([]);
  expect(existsSync(join(target, "tasks.md"))).toBe(false);
  expect(existsSync(join(ctx.session.dir, "tasks.md"))).toBe(false);
  mkdirSync(join(target, "tasks.md"));
  const warnings = writeBoard(makeContext(dir, { env: { DANACO_SESSION: target } }), settings(), state());
  expect(warnings.length).toBe(1);
  expect(warnings[0]).toContain("board tasks.md was not written");
  expect(existsSync(join(ctx.session.dir, "tasks.md"))).toBe(true);
});

test("no copy is written to a directory that belongs to another session or to a path that is not a directory", () => {
  const ctx = makeContext(dir, { session: "0a1b2c3d-own" });
  const primary = join(ctx.session.dir, "tasks.md");
  const foreign = join(dir, "run-ffffffff");
  const own = join(dir, "run-0a1b2c3d");
  const file = join(dir, "plain-file");
  mkdirSync(foreign);
  mkdirSync(own);
  writeFileSync(file, "x", "utf8");
  expect(ownsSessionDir(ctx.session.id, { DANACO_SESSION: foreign })).toBe(false);
  expect(sessionCopyPath(primary, ctx.session.id, { DANACO_SESSION: foreign })).toBeUndefined();
  expect(sessionCopyPath(primary, ctx.session.id, { DANACO_SESSION: own })).toBe(join(own, "tasks.md"));
  expect(sessionCopyPath(primary, "", { DANACO_SESSION: foreign })).toBe(join(foreign, "tasks.md"));
  expect(writableSessionDir({ DANACO_SESSION: file })).toBe("");
  expect(writableSessionDir({ DANACO_SESSION: "  " + own + " " })).toBe(own);
});
