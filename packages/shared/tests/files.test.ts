// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/tests/files.test.ts
// Responsibility:   Testy zapisu atomowego plików oraz kolejki zadań szeregowanych według klucza.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createKeyedQueue, writeFileAtomic, writeFileAtomicSync } from "@danaco-code-cli/shared/index.ts";

const directory = await mkdtemp(join(tmpdir(), "danaco-shared-"));

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

test("an atomic write creates the file with the text and owner-only access by default", async () => {
  const path = join(directory, "state.json");
  await writeFileAtomic(path, '{"a":1}');
  expect(await readFile(path, "utf8")).toBe('{"a":1}');
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await readdir(directory)).filter((name) => name.includes(".tmp."))).toEqual([]);
});

test("an atomic write replaces existing content and applies the requested mode", async () => {
  const path = join(directory, "roster.json");
  await writeFile(path, "old");
  await writeFileAtomic(path, "new", { mode: 0o644 });
  expect(await readFile(path, "utf8")).toBe("new");
  expect((await stat(path)).mode & 0o777).toBe(0o644);
});

test("a caller-provided temporary name is used and overwritten when it already exists", async () => {
  const path = join(directory, "counter.json");
  const temporary = `${path}.123.tmp`;
  await writeFile(temporary, "stale");
  await writeFileAtomic(path, "fresh", { temporary });
  expect(await readFile(path, "utf8")).toBe("fresh");
  expect((await readdir(directory)).includes("counter.json.123.tmp")).toBe(false);
});

test("a failed rename removes the temporary file and leaves the target untouched", async () => {
  const target = join(directory, "missing-directory", "file.json");
  const temporary = join(directory, "orphan.tmp");
  await expect(writeFileAtomic(target, "text", { temporary })).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect((await readdir(directory)).includes("orphan.tmp")).toBe(false);
});

test("a write into a missing directory without a temporary name fails without leaving files", async () => {
  const before = await readdir(directory);
  await expect(writeFileAtomic(join(directory, "absent", "x.json"), "text")).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(await readdir(directory)).toEqual(before);
});

test("a write that fails after the random temporary file was created removes that file", async () => {
  const before = await readdir(directory);
  await expect(writeFileAtomic(join(directory, "broken.json"), 42 as unknown as string)).rejects.toThrow();
  expect(await readdir(directory)).toEqual(before);
});

test("tasks with the same key run one after another in submission order", async () => {
  const queue = createKeyedQueue();
  const order: string[] = [];
  const slow = queue.run("file", async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    order.push("first");
    return 1;
  });
  const fast = queue.run("file", async () => {
    order.push("second");
    return 2;
  });
  expect(await Promise.all([slow, fast])).toEqual([1, 2]);
  expect(order).toEqual(["first", "second"]);
});

test("tasks with different keys do not wait for each other", async () => {
  const queue = createKeyedQueue();
  const order: string[] = [];
  const slow = queue.run("a", async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    order.push("a");
  });
  const fast = queue.run("b", async () => {
    order.push("b");
  });
  await Promise.all([slow, fast]);
  expect(order).toEqual(["b", "a"]);
});

test("a failing task rejects its caller, lets the next task run and the key is released", async () => {
  const queue = createKeyedQueue();
  const failing = queue.run("file", async () => {
    throw new Error("write failed");
  });
  const next = queue.run("file", async () => "done");
  await expect(failing).rejects.toThrow("write failed");
  expect(await next).toBe("done");
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(queue.pendingKeys()).toBe(0);
});

test("a synchronous atomic write stores the text and keeps the process default mode", () => {
  const path = join(directory, "sync-state.json");
  writeFileAtomicSync(path, "one");
  writeFileAtomicSync(path, "two");
  expect(readFileSync(path, "utf8")).toBe("two");
  expect(statSync(path).mode & 0o777).toBe(0o666 & ~process.umask());
});

test("a synchronous atomic write honours the mode and the temporary name and cleans up on failure", () => {
  const path = join(directory, "sync-counter.json");
  const temporary = `${path}.77.tmp`;
  writeFileAtomicSync(path, "value", { mode: 0o600, temporary });
  expect(readFileSync(path, "utf8")).toBe("value");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(existsSync(temporary)).toBe(false);
  const orphan = join(directory, "sync-orphan.tmp");
  expect(() => writeFileAtomicSync(join(directory, "nowhere", "x.json"), "text", { temporary: orphan })).toThrow();
  expect(existsSync(orphan)).toBe(false);
  expect(() => writeFileAtomicSync(join(directory, "nowhere", "y.json"), "text")).toThrow();
});

test("a synchronous write that fails after the random temporary file was created removes that file", () => {
  const before = readdirSync(directory);
  expect(() => writeFileAtomicSync(join(directory, "sync-broken.json"), 42 as unknown as string)).toThrow();
  expect(readdirSync(directory)).toEqual(before);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
