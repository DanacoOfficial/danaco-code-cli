// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu pamięci podręcznej rdzenia: skrót treści, odpowiedź „bez zmian”, cache treści
// w pamięci i na dysku oraz migawki wyniku dla kursorów stronicowania.

import { expect, test } from "bun:test";
import { existsSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheDir, ContentCache, CursorExpired, etag, etagLength, fileValidator, isUnchanged, SnapshotStore, splitCursor } from "../../../src/tools/core/index.ts";
import { fakeClock, plainRuntime, tempRoot, testRuntime } from "./helpers.ts";

/** Kontekst rdzenia z pustym środowiskiem dla wywołań bez ustawień. */
const RUNTIME = plainRuntime();

test("etag is a sha256 prefix of the configured length, deterministic for structures and clamped to 4-64", () => {
  expect(etag("treść", undefined, { DANACO_TOOLS_CORE_ETAG_LEN: "12" })).toHaveLength(12);
  expect(etag("treść", undefined, {})).toBe(etag(new TextEncoder().encode("treść"), undefined, {}));
  expect(etag("a", 6, {})).toBe(etag("a", undefined, {}).slice(0, 6));
  expect(etag("a", undefined, { DANACO_TOOLS_CORE_ETAG_LEN: "20" })).toHaveLength(20);
  expect(etag("x", undefined, { DANACO_TOOLS_CORE_ETAG_LEN: "abc" })).toHaveLength(12);
  expect(etagLength({ DANACO_TOOLS_CORE_ETAG_LEN: "2" })).toBe(4);
  expect(etagLength({ DANACO_TOOLS_CORE_ETAG_LEN: "99" })).toBe(64);
  expect(etag({ b: 1, a: [1, 2] }, undefined, {})).toBe(etag({ a: [1, 2], b: 1 }, undefined, {}));
  expect(etag({ a: 1 }, undefined, {})).not.toBe(etag({ a: 2 }, undefined, {}));
});

test("isUnchanged accepts only a trimmed non-empty string equal to the current etag", () => {
  const current = etag("zawartość", undefined, {});
  expect(isUnchanged(current, current)).toBe(true);
  expect(isUnchanged(" " + current + " ", current)).toBe(true);
  expect(isUnchanged(etag("inna", undefined, {}), current)).toBe(false);
  for (const empty of [null, "", "  ", 5, undefined]) expect(isUnchanged(empty, current)).toBe(false);
});

test("fileValidator returns an empty list for a missing file and changes when the content changes", () => {
  const { root, cleanup } = tempRoot();
  try {
    const path = join(root, "f.txt");
    expect(fileValidator(path)).toEqual([]);
    writeFileSync(path, "a");
    const first = fileValidator(path);
    expect(first[0]).toBe(path);
    writeFileSync(path, "ab");
    expect(fileValidator(path)).not.toEqual(first);
    expect(cacheDir({ TMPDIR: root })).toBe(join(root, "danaco-tools", "cache"));
    expect(cacheDir({ DANACO_TOOLS_CORE_CACHE_DIR: "/c" })).toBe("/c");
  } finally {
    cleanup();
  }
});

test("the memory LRU evicts the oldest entry beyond the byte limit and refreshes entries on get", () => {
  const store = new ContentCache({ runtime: RUNTIME, memoryBytes: 10, directory: "" });
  store.put("a", "12345");
  store.put("b", "12345");
  store.get("a");
  store.put("c", "12345");
  expect([store.get("a"), store.get("b"), store.get("c")]).toEqual(["12345", undefined, "12345"]);
  store.clear();
  expect(store.size).toBe(0);
});

test("a validator mismatch invalidates the entry and the disk level survives a new instance with private files", () => {
  const { root, cleanup } = tempRoot();
  try {
    const store = new ContentCache({ runtime: RUNTIME, directory: root });
    store.put("k", "wartość", ["path", 1, 100, 7]);
    expect(store.get("k", ["path", 1, 100, 7])).toBe("wartość");
    expect(store.get("k", ["path", 1, 101, 7])).toBeUndefined();
    const first = new ContentCache({ runtime: RUNTIME, directory: root });
    first.put("d", "z dysku", ["v"]);
    const second = new ContentCache({ runtime: RUNTIME, directory: root });
    expect(second.get("d", ["v"])).toBe("z dysku");
    expect(second.get("d", ["inny"])).toBeUndefined();
    expect(second.get("d", ["v"])).toBe("z dysku");
    const files = readdirSync(root).filter((name) => name.endsWith(".json"));
    expect(files).toHaveLength(2);
    expect(statSync(join(root, files[0] ?? "")).mode & 0o777).toBe(0o600);
  } finally {
    cleanup();
  }
});

test("the disk limit removes the oldest files until the total fits", () => {
  const { root, cleanup } = tempRoot();
  try {
    const store = new ContentCache({ runtime: RUNTIME, directory: root, diskBytes: 600 });
    for (let index = 0; index < 6; index++) {
      store.put("k" + index, "x".repeat(150));
      const newest = readdirSync(root).filter((name) => name.endsWith(".json")).map((name) => join(root, name)).sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0] ?? "";
      utimesSync(newest, index + 1, index + 1);
    }
    const total = readdirSync(root).filter((name) => name.endsWith(".json")).reduce((sum, name) => sum + statSync(join(root, name)).size, 0);
    expect(total).toBeLessThanOrEqual(600);
  } finally {
    cleanup();
  }
});

test("paging through a snapshot is stable, repeatable and unaffected by changes of the source", () => {
  const { root, cleanup } = tempRoot();
  try {
    const store = new SnapshotStore({ ttlS: 300, maxSnapshots: 2, directory: root, runtime: testRuntime(root) });
    const items = [0, 1, 2, 3, 4, 5, 6];
    const cursor = store.put(items, {}, "s1");
    expect(cursor).toMatch(/^[A-Za-z0-9_-]{12}\.0$/);
    const [page, next, total] = store.page(cursor, 3, "s1");
    expect([page, total]).toEqual([[0, 1, 2], 7]);
    items.push(99);
    const [second, third] = store.page(next, 3, "s1");
    expect(second).toEqual([3, 4, 5]);
    expect(store.page(third, 3, "s1")).toEqual([[6], null, 7]);
    const repeat = store.put(["a", "b", "c", "d", "e", "f"]);
    expect(store.page(repeat, 2)[0]).toEqual(store.page(repeat, 2)[0]);
    expect(store.page(repeat, 0)[0]).toEqual(["a"]);
  } finally {
    cleanup();
  }
});

test("an expired, unknown, malformed or foreign-session cursor raises CursorExpired with its code", () => {
  const { root, cleanup } = tempRoot();
  try {
    const clock = fakeClock();
    const store = new SnapshotStore({ ttlS: 300, maxSnapshots: 2, directory: root, runtime: testRuntime(root, {}, clock) });
    const cursor = store.put([1, 2, 3]);
    clock.advance(10 ** 13);
    expect(() => store.page(cursor, 1)).toThrow(CursorExpired);
    try {
      store.page(cursor, 1);
    } catch (failure) {
      expect((failure as CursorExpired).code).toBe("cursor_expired");
    }
    for (const bad of ["brak.0", "../../etc/passwd", "", null]) expect(() => store.page(bad, 1)).toThrow(CursorExpired);
    expect(() => splitCursor("abcd.0")).not.toThrow();
    expect(splitCursor("abcd.12")).toEqual(["abcd", 12]);
    const owned = store.put([1], {}, "s1");
    expect(() => store.page(owned, 1, "s2")).toThrow(CursorExpired);
    expect(store.page(owned, 1, "")[0]).toEqual([1]);
  } finally {
    cleanup();
  }
});

test("the snapshot limit evicts the oldest from memory and disk and stale files are pruned from the directory", () => {
  const { root, cleanup } = tempRoot();
  try {
    const store = new SnapshotStore({ ttlS: 300, maxSnapshots: 2, directory: root, runtime: testRuntime(root) });
    const first = store.put([1]);
    store.put([2]);
    store.put([3]);
    expect(store.size).toBe(2);
    expect(readdirSync(root).filter((name) => name.endsWith(".json"))).toHaveLength(2);
    expect(() => store.page(first, 1)).toThrow(CursorExpired);
    const old = store.put([1]);
    const path = join(root, (old.split(".")[0] ?? "") + ".json");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    utimesSync(path, 1, 1);
    store.put([2]);
    expect(existsSync(path)).toBe(false);
    const memoryOnly = new SnapshotStore({ directory: "", runtime: testRuntime(root) });
    expect(memoryOnly.page(memoryOnly.put(["x"]), 1)[0]).toEqual(["x"]);
  } finally {
    cleanup();
  }
});

test("a corrupted or empty snapshot file raises CursorExpired instead of a TypeError", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root);
    const cursor = new SnapshotStore({ ttlS: 300, directory: root, runtime }).put([1, 2]);
    const path = join(root, (cursor.split(".")[0] ?? "") + ".json");
    for (const content of ["null", "{}", "[]", "\"text\"", "{\"items\":5}", "{broken"]) {
      writeFileSync(path, content);
      expect(() => new SnapshotStore({ ttlS: 300, directory: root, runtime }).page(cursor, 1)).toThrow(CursorExpired);
    }
  } finally {
    cleanup();
  }
});

test("a snapshot written by a previous instance is read back from disk until its TTL passes", () => {
  const { root, cleanup } = tempRoot();
  try {
    const clock = fakeClock();
    const runtime = testRuntime(root, {}, clock);
    const cursor = new SnapshotStore({ ttlS: 300, directory: root, runtime }).put([7, 8]);
    const reader = new SnapshotStore({ ttlS: 300, directory: root, runtime });
    expect(reader.page(cursor, 5)).toEqual([[7, 8], null, 2]);
    clock.advance(301_000);
    expect(() => new SnapshotStore({ ttlS: 300, directory: root, runtime }).page(cursor, 5)).toThrow(CursorExpired);
  } finally {
    cleanup();
  }
});
