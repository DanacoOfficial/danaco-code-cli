// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy magazynu zadań i blokad plikowych: ścieżki, trwałość, uszkodzony plik, transakcje oraz
// formaty czasu.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LockError, StoreError, acquireLock, formatTime, parseTime, tryLock } from "../../../src/tools/cron/index.ts";
import { NOW, makeSession } from "./helpers.ts";
import type { Session } from "./helpers.ts";

/** Sesja bieżącego testu, usuwana po każdym teście. */
let session: Session;
afterEach(() => session?.dispose());

describe("store paths and persistence", () => {
  test("It places the store under <session>/cron and the inbox in the session directory.", () => {
    session = makeSession();
    expect(session.service.store.directory()).toBe(join(session.dir, "cron"));
    expect(session.service.store.inboxPath()).toBe(join(session.dir, "inbox.jsonl"));
  });

  test("It persists a created job between transactions and writes jobs.json with private permissions.", () => {
    session = makeSession();
    session.service.jobs.create({ schedule: "every 1m", message: "a" }, NOW);
    expect(session.service.store.snapshot().map((job) => job.id)).toEqual(["cron-1"]);
    const path = join(session.dir, "cron", "jobs.json");
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).mode & 0o077).toBe(0);
    expect(statSync(join(session.dir, "cron")).mode & 0o007).toBe(0);
  });

  test("It does not write jobs.json when a transaction changes nothing.", () => {
    session = makeSession();
    session.service.store.snapshot();
    expect(existsSync(join(session.dir, "cron", "jobs.json"))).toBe(false);
  });

  test("It treats a missing or empty file as an empty store.", () => {
    session = makeSession();
    mkdirSync(join(session.dir, "cron"));
    writeFileSync(join(session.dir, "cron", "jobs.json"), "");
    expect(session.service.store.snapshot()).toEqual([]);
  });

  test("It quarantines a corrupted or non-object file, reports StoreError once and then starts empty.", () => {
    session = makeSession();
    const path = join(session.dir, "cron", "jobs.json");
    mkdirSync(join(session.dir, "cron"));
    for (const content of ["{niepoprawny", "[1]"]) {
      writeFileSync(path, content);
      let caught: unknown;
      try {
        session.service.store.snapshot();
      } catch (failure) {
        caught = failure;
      }
      expect(caught).toBeInstanceOf(StoreError);
      expect((caught as Error).message).toMatch(/corrupted; the file was kept as/);
      expect(existsSync(path)).toBe(false);
      expect(session.service.store.snapshot()).toEqual([]);
    }
    expect(readdirSync(join(session.dir, "cron")).filter((name) => name.includes(".corrupt-")).length).toBe(2);
  });

  test("It skips entries without an id and keeps the sequence counter when reading.", () => {
    session = makeSession();
    mkdirSync(join(session.dir, "cron"));
    writeFileSync(join(session.dir, "cron", "jobs.json"), JSON.stringify({ seq: 7, jobs: [{ id: "cron-7", state: "active" }, { nope: 1 }, 3] }));
    const jobs = session.service.store.snapshot();
    expect(jobs.map((job) => job.id)).toEqual(["cron-7"]);
    const id = session.service.store.transaction((document) => document.nextId());
    expect(id).toBe("cron-8");
  });

  test("It rejects a nested transaction as a programming error.", () => {
    session = makeSession();
    expect(() => session.service.store.transaction(() => session.service.store.snapshot())).toThrow(StoreError);
  });

  test("It formats and parses local times and rejects malformed or impossible times.", () => {
    expect(formatTime(NOW)).toBe("2026-11-08T20:31:45");
    expect(parseTime("2026-11-08T20:31:45")).toBe(NOW);
    expect(() => parseTime("x")).toThrow(RangeError);
    expect(() => parseTime("2026-02-31T00:00:00")).toThrow(RangeError);
  });
});

describe("file locks", () => {
  test("It holds an exclusive lock per path, refuses a second holder and allows reacquiring after release.", () => {
    session = makeSession();
    const path = join(session.dir, "x.lock");
    const first = tryLock(path);
    expect(first).not.toBeNull();
    expect(tryLock(path)).toBeNull();
    expect(statSync(path).mode & 0o077).toBe(0);
    first!.release();
    first!.release();
    const second = tryLock(path);
    expect(second).not.toBeNull();
    second!.release();
  });

  test("It takes over a lock left by a dead process and times out on a live holder.", () => {
    session = makeSession();
    const path = join(session.dir, "y.lock");
    writeFileSync(path, "999999");
    const lock = tryLock(path);
    expect(lock).not.toBeNull();
    expect(() => acquireLock(path, 20, 5)).toThrow(LockError);
    lock!.release();
  });

  test("It blocks a store transaction while the store lock is held by a live holder.", () => {
    session = makeSession({ DANACO_TOOLS_CRON_LOCK_WAIT_MS: "0" });
    const lock = tryLock(join(session.service.store.directory(true), "jobs.lock"));
    expect(() => session.service.store.snapshot()).toThrow(LockError);
    lock!.release();
    expect(session.service.store.snapshot()).toEqual([]);
  });
});
