// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Jobs: stan, wyjście przyrostowe, czekanie, zatrzymanie, ponowienie, usuwanie
// zakończonych zadań i wykaz powłok.

import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { closeRuntimes, runtimeFor } from "../../../src/tools/shell/state.ts";
import { makeHarness, pause, waitUntil } from "./helpers.ts";

/** Zestaw testowy z osobnym katalogiem i sesją. */
const harness = makeHarness("jobs");
/** Wywołuje narzędzie Jobs z podanymi polami. */
const jobs = (input: Record<string, unknown>) => harness.call("Jobs", input);
/** Uruchamia polecenie w tle i zwraca identyfikator zadania. */
const background = async (command: string, extra: Record<string, unknown> = {}): Promise<string> => {
  const result = await harness.call("Bash", { command, background: true, ...extra });
  return (result.data as Record<string, unknown>)["jobId"] as string;
};

afterAll(async () => {
  await closeRuntimes();
});

test("action is required, unknown jobs give not_found, and status or output without jobs give not_found too", async () => {
  expect((await harness.callError("Jobs", {})).code).toBe("invalid_argument");
  expect((await harness.callError("Jobs", { action: "status" })).message).toBe("No background jobs in this session.");
  expect((await harness.callError("Jobs", { action: "status", job_id: "job-99" })).message).toBe("Job job-99 does not exist in this session.");
  expect((await harness.callError("Jobs", { action: "stop" })).message).toContain("job_id is required");
  expect((await harness.callError("Jobs", { action: "rerun" })).code).toBe("invalid_argument");
  expect((await jobs({ action: "list" })).text).toBe("0");
  expect((await jobs({ action: "wait_any", wait_s: 0 })).text).toBe("OK 0");
});

test("status and list rows show state, id, exit code, age and a quoted label; the last background job is the default", async () => {
  const first = await background("echo one", { label: "first job" });
  const second = await background("echo two; exit 3", { label: "second" });
  await pause(800);
  const status = await jobs({ action: "status" });
  expect(status.text).toMatch(new RegExp("^FAIL " + second + " 3 \\d+s$"));
  const explicit = await jobs({ action: "status", job_id: first, wait_s: 1 });
  expect(explicit.text).toMatch(new RegExp("^DONE " + first + " 0 \\d+s$"));
  const list = await jobs({ action: "list" });
  const rows = list.text.split("\n");
  expect(rows[0]).toMatch(new RegExp('^DONE ' + first + ' 0 \\d+s "first job"$'));
  expect(rows[1]).toMatch(new RegExp("^FAIL " + second + " 3 \\d+s second$"));
  expect(list.view.root.children?.[0]?.kind).toBe("table");
  const data = status.data as Record<string, unknown>;
  expect(data["exitCode"]).toBe(3);
  expect(data["notify"]).toBe("exit");
});

test("output returns the increment from cursor or since with nextCursor, prefixes the state row when finished and rejects a bad cursor", async () => {
  const jobId = await background("echo a; echo b; echo err >&2");
  const first = await jobs({ action: "output", job_id: jobId, wait_s: 1, until: "exit" });
  expect(first.text).toMatch(new RegExp("^DONE " + jobId + " 0 \\d+s\\na\\nb\\nerr$"));
  const data = first.data as Record<string, unknown>;
  expect(data["nextCursor"]).toBe("4.4");
  expect(data["outputLines"]).toBe(3);
  const again = await jobs({ action: "output", job_id: jobId, cursor: data["nextCursor"] });
  expect(again.text).toMatch(new RegExp("^DONE " + jobId + " 0 \\d+s$"));
  const since = await jobs({ action: "output", job_id: jobId, since: 2 });
  expect(since.text).toContain("b\nr");
  expect((await harness.callError("Jobs", { action: "output", job_id: jobId, cursor: "bad" })).code).toBe("invalid_argument");
  const summary = await jobs({ action: "output", job_id: jobId, output: "summary" });
  expect(summary.text.split("\n")[0]).toMatch(/ errors=0$/);
});

test("wait_s is capped by the ceiling, until and wait_for wait without wait_s, and wait_for returns lines from the match", async () => {
  const jobId = await background("echo start; sleep 0.4; echo MARK found; sleep 0.3; echo end");
  const started = Date.now();
  const matched = await jobs({ action: "output", job_id: jobId, wait_for: "MARK" });
  expect(Date.now() - started).toBeLessThan(2500);
  expect(matched.text.split("\n")[0]).toContain("MARK found");
  const capped = Date.now();
  await jobs({ action: "status", job_id: jobId, wait_s: 60 });
  expect(Date.now() - capped).toBeLessThan(2500);
  const final = await jobs({ action: "output", job_id: jobId, until: "exit", wait_s: 1 });
  expect(final.text).toMatch(new RegExp("^DONE " + jobId + " 0 "));
}, 15000);

test("stop sends the chosen signal and KILL after grace, is harmless on finished jobs, and reports OK stop", async () => {
  const jobId = await background("trap '' TERM; python3 -c 'import time; time.sleep(30)'");
  await waitUntil(() => fs.existsSync(path.join(harness.root, "jobs", "test-" + path.basename(harness.root), jobId, "pgid")));
  const stopped = await jobs({ action: "stop", job_id: jobId, signal: "TERM", grace_s: 0.5 });
  expect(stopped.text).toBe("OK stop " + jobId);
  expect((stopped.data as Record<string, unknown>)["state"]).toBe("stopped");
  const again = await jobs({ action: "stop", job_id: jobId });
  expect(again.text).toBe("OK stop " + jobId);
  const status = await jobs({ action: "status", job_id: jobId });
  expect(status.text).toMatch(new RegExp("^STOP " + jobId + " "));
}, 15000);

test("rerun repeats the stored command with the same validation and metadata, refusing internal jobs and missing directories", async () => {
  const dir = path.join(harness.root, "work");
  fs.mkdirSync(dir);
  const input = path.join(harness.root, "rerun-in.txt");
  fs.writeFileSync(input, "fed\n");
  const jobId = await background("cat; pwd; echo $TMPDIR", { cwd: dir, label: "repeat", merge_stderr: true, timeout_s: 60, stdin_file: input, env: { TMPDIR: "/t" }, progress_regex: "(\\d+)%", notify: "error" });
  await jobs({ action: "status", job_id: jobId, wait_s: 1, until: "exit" });
  const rerun = await jobs({ action: "rerun", job_id: jobId });
  expect(rerun.text).toMatch(/^JOB job-\d+$/);
  const fresh = (rerun.data as Record<string, unknown>)["jobId"] as string;
  const output = await jobs({ action: "output", job_id: fresh, wait_s: 1, until: "exit" });
  expect(output.text).toContain("fed\n" + dir + "\n/t");
  const runtime = runtimeFor(harness.context);
  const meta = runtime.manager.get(fresh).meta;
  expect(meta.label).toBe("repeat");
  expect(meta.merge_stderr).toBe(true);
  expect(meta.timeout_s).toBe(60);
  expect(meta.progress_regex).toBe("(\\d+)%");
  expect(meta.notify).toBe("error");
  expect(meta.rerun_of).toBe(jobId);
  fs.rmSync(dir, { recursive: true });
  expect((await harness.callError("Jobs", { action: "rerun", job_id: jobId })).code).toBe("not_found");
  const noInput = await background("cat", { stdin_file: input });
  fs.rmSync(input);
  await jobs({ action: "status", job_id: noInput, wait_s: 1, until: "exit" });
  expect((await harness.callError("Jobs", { action: "rerun", job_id: noInput })).message).toContain("input file");
  const internal = runtime.manager.beginInternal("Read");
  const refused = await harness.callError("Jobs", { action: "rerun", job_id: internal.jobId });
  expect(refused.code).toBe("invalid_argument");
  expect(refused.message).toContain("tool Read");
  runtime.manager.finishInternal(internal, "done", false);
}, 15000);

test("purge removes finished jobs older than older_than_s and reports the count", async () => {
  const before = (await jobs({ action: "list" })).text.split("\n").length;
  expect(before).toBeGreaterThan(1);
  const kept = await jobs({ action: "purge", older_than_s: 3600 });
  expect(kept.text).toBe("OK purge 0");
  const purged = await jobs({ action: "purge" });
  expect(purged.text).toMatch(/^OK purge [1-9]\d*$/);
  expect((purged.data as Record<string, unknown>)["purged"]).toBeGreaterThan(0);
  expect((await jobs({ action: "list" })).text).toBe("0");
});

test("wait_any returns the first finished job as a status row or OK 0 with the running list, and progress_regex appends a percentage", async () => {
  const slow = await background("python3 -c 'import time; time.sleep(30)'");
  const quick = await background("sleep 0.3; echo 40%");
  const result = await jobs({ action: "wait_any", wait_s: 1 });
  expect(result.text).toMatch(new RegExp("^DONE " + quick + " 0 \\d+s$"));
  const waiting = await jobs({ action: "wait_any", wait_s: 0 });
  expect(waiting.text).toBe("OK 0\nrunning: " + slow);
  const percent = await jobs({ action: "status", job_id: quick, progress_regex: "(\\d+)%" });
  expect(percent.text).toMatch(new RegExp("^DONE " + quick + " 0 \\d+s · 40 %$"));
  const plain = await jobs({ action: "status", job_id: quick });
  expect(plain.text).toMatch(new RegExp("^DONE " + quick + " 0 \\d+s$"));
  const listed = await jobs({ action: "list", progress_regex: "(\\d+)%" });
  expect(listed.text).toContain(quick + " 0");
  expect(listed.text).toContain("· 40 %");
  expect((await harness.callError("Jobs", { action: "status", job_id: quick, progress_regex: "(" })).message).toContain("progress_regex");
  await jobs({ action: "stop", job_id: slow, signal: "KILL", grace_s: 1 });
}, 15000);

test("shells lists bash sessions and stop, rerun and purge consult the permission gate", async () => {
  await harness.call("Bash", { command: "true" });
  const shells = await jobs({ action: "shells" });
  expect(shells.text).toMatch(/^IDLE main pid=\d+ cwd=\S+/);
  const items = (shells.data as { shells: Array<{ shell: string; busy: boolean }> }).shells;
  expect(items[0]?.shell).toBe("main");
  expect(items[0]?.busy).toBe(false);
  const asked: string[] = [];
  harness.permission = (request) => {
    asked.push(request.tool + ":" + String(request.input["action"]));
    return { behavior: "deny", reason: "no" };
  };
  expect((await harness.callError("Jobs", { action: "purge" })).code).toBe("permission");
  expect((await harness.callError("Jobs", { action: "stop", job_id: "job-1" })).code).toBe("permission");
  expect((await harness.callError("Jobs", { action: "rerun", job_id: "job-1" })).code).toBe("permission");
  expect(asked).toEqual(["Jobs:purge", "Jobs:stop", "Jobs:rerun"]);
  expect((await jobs({ action: "list" })).text).not.toBe("");
  harness.permission = () => ({ behavior: "allow" });
});
