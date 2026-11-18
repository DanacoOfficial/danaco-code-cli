// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy migawek kursora: strony, wygasanie i wypieranie najstarszych.

import { expect, test } from "bun:test";
import { ToolError } from "../../../src/tools/tool.ts";
import { SnapshotStore } from "../../../src/tools/session/snapshots.ts";

/** Granice migawek kursora używane w testach. */
const LIMITS = { ttlS: 300, max: 2 };

test("put returns a first-page cursor and page walks the snapshot with a following cursor until the end", () => {
  const store = new SnapshotStore();
  const cursor = store.put([1, 2, 3, 4, 5], { view: "render" }, "s", 0, LIMITS);
  expect(cursor.endsWith(".0")).toBe(true);
  const first = store.page(cursor, 2, "s", 0, LIMITS);
  expect(first).toEqual({ items: [1, 2], next: cursor.replace(/\.0$/, ".2"), total: 5 });
  const second = store.page(first.next, 2, "s", 0, LIMITS);
  expect(second.items).toEqual([3, 4]);
  const third = store.page(second.next, 2, "s", 0, LIMITS);
  expect(third).toEqual({ items: [5], next: "", total: 5 });
  expect(store.get(cursor, "s", 0, LIMITS).meta).toEqual({ view: "render" });
});

test("get rejects malformed, unknown, expired and foreign-session cursors with cursor_expired", () => {
  const store = new SnapshotStore();
  const cursor = store.put(["a"], {}, "s", 0, LIMITS);
  for (const bad of ["nieistniejacy.0", "x", 5, "ab.0"]) {
    try {
      store.get(bad, "s", 0, LIMITS);
      expect(true).toBe(false);
    } catch (failure) {
      expect((failure as ToolError).code).toBe("cursor_expired");
    }
  }
  expect(() => store.get(cursor, "other", 0, LIMITS)).toThrow(ToolError);
  expect(() => store.get(cursor, "s", 301_000, LIMITS)).toThrow("expired");
});

test("put evicts the oldest snapshots above the maximum", () => {
  const store = new SnapshotStore();
  const first = store.put(["a"], {}, "s", 0, LIMITS);
  store.put(["b"], {}, "s", 1, LIMITS);
  store.put(["c"], {}, "s", 2, LIMITS);
  expect(store.size()).toBe(2);
  expect(() => store.get(first, "s", 2, LIMITS)).toThrow(ToolError);
});
