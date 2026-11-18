// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy dziennika aktywności: odmiana, przycinanie, czas trwania, wiersze i odczyt zdarzeń.

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { clip, epoch, formatDuration, formatRow, iso, iterEvents, lastEvents, plural } from "../../../src/tools/session/activity.ts";
import { fixture, record } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Układ wiersza dziennika z wartościami domyślnymi pierwowzoru. */
const LAYOUT = { rowLimit: 200, statusWidth: 10, toolWidth: 13 };
/** Środowisko testowe bieżącego testu. */
let env: Fixture | undefined;
afterEach(() => env?.cleanup());

test("plural follows Polish declension for one, few and many", () => {
  expect([1, 2, 5, 22, 12, 0].map((n) => plural(n, "plik", "pliki", "plików"))).toEqual(["plik", "pliki", "plików", "pliki", "plików", "plików"]);
});

test("clip flattens whitespace and replaces the middle with an ellipsis above the limit", () => {
  expect(clip("  a   b ", 10)).toBe("a b");
  const clipped = clip("x".repeat(120), 80);
  expect(clipped).toHaveLength(80);
  expect(clipped).toContain("…");
});

test("formatDuration renders seconds with a comma, minutes and hours", () => {
  expect(formatDuration(200)).toBe("0,2 s");
  expect(formatDuration(38_000)).toBe("38,0 s");
  expect(formatDuration(252_000)).toBe("4 min 12 s");
  expect(formatDuration(3_900_000)).toBe("1 h 5 min");
});

test("epoch parses ISO timestamps with or without Z and space separators and rejects other text", () => {
  expect(epoch("2026-11-05T10:00:00Z")).toBe(epoch("2026-11-05 10:00:00"));
  expect(epoch("brak")).toBeUndefined();
  expect(epoch(undefined)).toBeUndefined();
  expect(iso(epoch("2026-11-05T10:00:00Z")!)).toBe("2026-11-05T10:00:00Z");
});

test("formatRow lays out clock, padded status and tool, target, digest, exit code, duration and detail rows", () => {
  const row = formatRow({ ts: "2026-11-05T10:00:01Z", status: "exited", exit_code: 3, tool: "shell_job", target: "job-1", digest: "done", phase: "end", elapsed_ms: 1500, detail: ["why"] }, LAYOUT);
  expect(row).toBe("10:00:01Z EXIT 3     shell_job     job-1 — done [1,5 s]\n  > why");
  expect(formatRow({ status: "running", tool: "Bash", target: "x" }, LAYOUT)).toBe("00:00:00Z RUNNING    Bash          x — - […]");
  expect(formatRow({ ts: "2026-11-05T10:00:01Z", status: "ok", tool: "Read", target: "y".repeat(300), digest: "z" }, LAYOUT).length).toBeLessThanOrEqual(200);
});

test("iterEvents returns parsed events in file order and skips broken lines and missing files", () => {
  env = fixture();
  record(env.sessionDir, { tool: "Read" }, 1);
  record(env.sessionDir, { tool: "Bash", status: "error" }, 2);
  writeFileSync(join(env.sessionDir, "activity.jsonl"), '{"broken\n', { flag: "a" });
  expect(iterEvents(env.sessionDir).map((event) => event.tool)).toEqual(["Read", "Bash"]);
  expect(iterEvents(join(env.root, "missing"))).toEqual([]);
});

test("lastEvents reads the activity.md tail without the file mark and detail lines, honoring the limit", () => {
  env = fixture();
  for (let n = 1; n <= 4; n++) record(env.sessionDir, n === 2 ? { tool: "Read", detail: ["reason"], status: "error" } : { tool: "Read" }, n);
  const rows = lastEvents(env.sessionDir, 10, 65_536);
  expect(rows).toHaveLength(4);
  expect(rows.every((row) => /^\d\d:\d\d:\d\dZ /.test(row))).toBe(true);
  expect(lastEvents(env.sessionDir, 2, 65_536)).toHaveLength(2);
  expect(lastEvents(env.sessionDir, 0, 65_536)).toEqual([]);
  expect(lastEvents(env.sessionDir, 10, 40).length).toBeLessThan(4);
  expect(lastEvents(join(env.root, "missing"), 5, 100)).toEqual([]);
});
