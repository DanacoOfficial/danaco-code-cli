// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Monitor: obserwacja jednego i wielu zadań, filtr wierszy, kursor oraz warunki
// powrotu match, exit i timeout.

import { afterAll, expect, test } from "bun:test";
import { decodeCursor, encodeCursor, readNew } from "../../../src/tools/shell/monitor.ts";
import { closeRuntimes } from "../../../src/tools/shell/state.ts";
import { ToolError } from "../../../src/tools/tool.ts";
import type { ToolResult } from "../../../src/tools/tool.ts";
import { makeHarness, openDescriptors, pause, tempDir } from "./helpers.ts";

/** Zestaw testowy z osobnym katalogiem i sesją. */
const harness = makeHarness("monitor");
/** Wywołuje narzędzie Monitor z podanymi polami. */
const monitor = (input: Record<string, unknown>) => harness.call("Monitor", input);
/** Uruchamia polecenie w tle i zwraca identyfikator zadania. */
const background = async (command: string, extra: Record<string, unknown> = {}): Promise<string> => {
  const result = await harness.call("Bash", { command, background: true, ...extra });
  return (result.data as Record<string, unknown>)["jobId"] as string;
};
/** Wiersze wyniku Monitor bez nagłówka i bez wiersza kursora. */
const body = (result: ToolResult): string[] => (result.text ?? "").split("\n").slice(1).filter((line) => !line.startsWith("cursor: "));
/** Kursor następnego wywołania z danych wyniku. */
const cursorOf = (result: ToolResult): string => (result.data as Record<string, unknown>)["nextCursor"] as string;

afterAll(async () => {
  await closeRuntimes();
});

test("with job_id the monitor returns the lines of both streams and the end event once the job is done", async () => {
  const jobId = await background("echo jeden; echo dwa; echo błąd >&2");
  const result = await monitor({ job_id: jobId, wait_s: 1, until: "exit" });
  expect((result.text ?? "").split("\n")[0]).toBe("MONITOR 3L 1E running: none");
  const lines = body(result);
  expect(lines[0]).toMatch(new RegExp("^DONE " + jobId + " 0 \\d+s$"));
  expect(lines.slice(1).sort()).toEqual([jobId + " | dwa", jobId + " | jeden", jobId + "! | błąd"].sort());
  const data = result.data as Record<string, unknown>;
  expect(data["running"]).toEqual([]);
  expect((data["lines"] as string[]).length).toBe(3);
  expect(result.view.root.kind).toBe("panel");
  const failed = await background("echo x; exit 4", { label: "padnie" });
  const fail = await monitor({ job_id: failed, wait_s: 1, until: "exit" });
  expect(body(fail)[0]).toMatch(new RegExp("^FAIL " + failed + " 4 \\d+s · padnie$"));
});

test("without job_id all running jobs are watched and the cursor reports a job started and finished between calls", async () => {
  const first = await background("sleep 0.5; echo pierwsze; python3 -c 'import time; time.sleep(30)'");
  const second = await background("sleep 0.5; echo drugie; python3 -c 'import time; time.sleep(30)'");
  const lines: string[] = [];
  let cursor = "";
  const end = Date.now() + 8000;
  while (Date.now() < end && lines.length < 2) {
    const result = await monitor({ wait_s: 1, ...(cursor !== "" ? { cursor } : {}) });
    lines.push(...body(result).filter((line) => line.includes(" | ")));
    cursor = cursorOf(result);
  }
  expect(lines.sort()).toEqual([first + " | pierwsze", second + " | drugie"].sort());
  const running = (await monitor({ wait_s: 0, cursor })).data as Record<string, unknown>;
  expect((running["running"] as string[]).sort()).toEqual([first, second].sort());
  const before = cursorOf(await monitor({ wait_s: 0 }));
  const between = await background("echo między");
  await pause(800);
  const after = body(await monitor({ wait_s: 0, cursor: before }));
  expect(after).toContain(between + " | między");
  expect(after.filter((line) => line.startsWith("DONE " + between + " ")).length).toBe(1);
  for (const job of [first, second]) await harness.call("Jobs", { action: "stop", job_id: job, signal: "KILL", grace_s: 1 });
}, 20000);

test("pattern filters lines but not end events, and invalid pattern, cursor or job are argument errors", async () => {
  const jobId = await background("echo szum; echo WAZNE jeden; echo szum; echo WAZNE dwa");
  const result = await monitor({ job_id: jobId, pattern: "WAZNE", wait_s: 1, until: "exit" });
  const lines = body(result);
  expect(lines[0]).toMatch(new RegExp("^DONE " + jobId + " 0 "));
  expect(lines.slice(1)).toEqual([jobId + " | WAZNE jeden", jobId + " | WAZNE dwa"]);
  expect((await harness.callError("Monitor", { job_id: jobId, pattern: "(" })).code).toBe("invalid_argument");
  expect((await harness.callError("Monitor", { job_id: jobId, cursor: "to nie kursor" })).code).toBe("invalid_argument");
  expect((await harness.callError("Monitor", { job_id: "job-99" })).code).toBe("not_found");
  expect((await harness.callError("Monitor", { wait_s: 5 })).code).toBe("invalid_argument");
});

test("the cursor returns only new lines, reports the end once and until controls when the call returns", async () => {
  const jobId = await background("echo a; echo b; sleep 0.6; echo c; sleep 0.6; echo d");
  const first = await monitor({ job_id: jobId, pattern: "^b$", wait_s: 1 });
  expect(body(first)).toEqual([jobId + " | b"]);
  const second = await monitor({ job_id: jobId, cursor: cursorOf(first), wait_s: 1 });
  expect(body(second)).toEqual([jobId + " | c"]);
  const started = Date.now();
  const third = await monitor({ job_id: jobId, cursor: cursorOf(second), wait_s: 1, until: "exit" });
  const lines = body(third);
  expect(lines.filter((line) => line.includes(" | "))).toEqual([jobId + " | d"]);
  expect(lines.filter((line) => line.startsWith("DONE ")).length).toBe(1);
  const again = await monitor({ job_id: jobId, cursor: cursorOf(third), wait_s: 0 });
  expect(body(again)).toEqual([]);
  expect((again.text ?? "").split("\n")[0]).toBe("MONITOR 0L 0E running: none");
  expect(Date.now() - started).toBeLessThan(3000);
  const slow = await background("sleep 0.4; echo późno; sleep 5");
  const match = Date.now();
  const early = await monitor({ job_id: slow, wait_s: 1, until: "match" });
  expect(Date.now() - match).toBeLessThan(1100);
  expect(body(early)).toEqual([slow + " | późno"]);
  const timeoutStart = Date.now();
  const full = await monitor({ job_id: slow, wait_s: 1, until: "timeout", cursor: cursorOf(early), max_lines: 5 });
  expect(Date.now() - timeoutStart).toBeGreaterThanOrEqual(950);
  expect((full.data as Record<string, unknown>)["running"]).toEqual([slow]);
  expect(harness.emitted.length).toBeGreaterThan(0);
  await harness.call("Jobs", { action: "stop", job_id: slow, signal: "KILL", grace_s: 1 });
}, 20000);

test("the cursor round-trips through base64url JSON and an empty cursor is the initial state", () => {
  const state = { offsets: { "job-1": [4, 0] as [number, number] }, reported: ["job-1"], since: 123 };
  expect(decodeCursor(encodeCursor(state))).toEqual(state);
  expect(decodeCursor("")).toEqual({ offsets: {}, reported: [], since: 0 });
  expect(() => decodeCursor(Buffer.from("[1]").toString("base64url"))).toThrow();
});

test("readNew releases the file handle when reading fails", () => {
  const directory = tempDir("monitor-handle");
  const before = openDescriptors();
  for (let attempt = 0; attempt < 5; attempt++) expect(readNew(directory, 0, false, 64)).toEqual([[], 0]);
  expect(openDescriptors()).toBe(before);
});

test("a cursor with malformed offsets is rejected as invalid_argument", () => {
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  for (const offsets of [{ "job-1": 5 }, { "job-1": [1] }, { "job-1": ["a", 2] }, { "job-1": [-1, 0] }, { "job-1": [1.5, 0] }, { "job-1": null }]) {
    expect(() => decodeCursor(encode({ offsets, reported: [], since: 0 }))).toThrow(ToolError);
    expect(() => decodeCursor(encode({ offsets, reported: [], since: 0 }))).toThrow("Field cursor does not come from a Monitor result.");
  }
  expect(() => decodeCursor("%%%")).toThrow("Field cursor does not come from a Monitor result.");
  expect(decodeCursor(encode({ offsets: { "job-1": [0, 7] }, reported: [], since: 2 })).offsets).toEqual({ "job-1": [0, 7] });
});
