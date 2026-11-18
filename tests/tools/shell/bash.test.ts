// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Bash: trwała sesja, przekazanie w tło po czasie pierwszego planu, limity,
// zadania w tle, szeregowanie powłok, tryb FOLLOW i anulowanie wywołania.

import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { closeRuntimes } from "../../../src/tools/shell/state.ts";
import { makeHarness, pause, waitUntil } from "./helpers.ts";

/** Zestaw testowy z osobnym katalogiem i sesją. */
const harness = makeHarness("bash");
/** Wywołuje narzędzie Bash z podanymi polami. */
const bash = (input: Record<string, unknown>) => harness.call("Bash", { command: "", ...input });
/** Polecenie czekające bez słowa zakazanego na pierwszym planie. */
const PY = "python3 -c 'import time; time.sleep(%s)'";

afterAll(async () => {
  await closeRuntimes();
});

test("session state persists between calls: cwd, variables, functions and aliases survive, and the OK line counts lines", async () => {
  await bash({ command: "cd /tmp && export EXP=1 && local_var=2 && f() { echo fn; } && shopt -s expand_aliases && alias al='echo alias'" });
  const result = await bash({ command: "pwd; echo $EXP-$local_var; f; al" });
  expect(result.text).toBe("/tmp\n1-2\nfn\nalias");
  expect((result.data as Record<string, unknown>)["exitCode"]).toBe(0);
  expect((result.data as Record<string, unknown>)["cwd"]).toBe("/tmp");
  expect((result.data as Record<string, unknown>)["shell"]).toBe("main");
  const quiet = await bash({ command: "echo a; echo b", quiet_on_success: true });
  expect(quiet.text).toMatch(/^OK (<0\.1s|\d+\.\ds) 2L$/);
  const empty = await bash({ command: "true" });
  expect(empty.text).toMatch(/^OK /);
  expect(result.view.root.kind).toBe("panel");
});

test("exit and set -e end the shell with EXIT and a note, and the next call gets a shell restored from the snapshot", async () => {
  await bash({ command: "keep=restored" });
  const result = await bash({ command: "echo before; exit 4" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^EXIT 4 /);
  expect(result.text).toContain("[the shell exited;");
  expect(result.text).toContain("before");
  const next = await bash({ command: "echo $keep" });
  expect(next.text).toContain("restored");
  expect(next.text).toContain("[new shell main restored from the state snapshot");
  const strict = await bash({ command: "set -e; false; echo unreachable" });
  expect(strict.isError).toBe(true);
  expect(strict.text).toMatch(/^EXIT 1 /);
});

test("a command longer than the foreground time is handed off to the background as BG and the session continues from the snapshot", async () => {
  const marker = path.join(harness.root, "bg-done");
  const result = await bash({ command: "echo early; " + PY.replace("%s", "5") + "; touch " + marker + "; echo late" });
  expect(result.text).toMatch(/^BG job-\d+ after 3s\n/);
  expect(result.text).toContain("--- output so far ---\nearly");
  expect(result.text).toContain("Jobs action=status");
  const data = result.data as Record<string, unknown>;
  expect(data["state"]).toBe("running");
  expect(data["background"]).toBe(true);
  const jobId = data["jobId"] as string;
  const status = await harness.call("Jobs", { action: "status", job_id: jobId });
  expect(status.text).toMatch(new RegExp("^RUN " + jobId + " - \\d+s$"));
  await waitUntil(() => fs.existsSync(marker), 10000);
  await pause(300);
  const done = await harness.call("Jobs", { action: "status", job_id: jobId });
  expect(done.text).toMatch(new RegExp("^DONE " + jobId + " 0 \\d+s$"));
  const after = await bash({ command: "echo after" });
  expect(after.text).toContain("after");
  const shells = await harness.call("Jobs", { action: "shells" });
  expect(shells.text).toMatch(/^IDLE main pid=\d+ cwd=/);
}, 20000);

test("timeout_s limits a handed off session command and the job is stopped after the limit", async () => {
  const result = await bash({ command: PY.replace("%s", "30"), timeout_s: 4 });
  expect(result.text).toMatch(/^BG job-\d+ after 3s\n/);
  expect(result.text).toContain("Whole-job limit: 4 s.");
  const jobId = (result.data as Record<string, unknown>)["jobId"] as string;
  await waitUntil(() => false, 2500).catch(() => undefined);
  await pause(1500);
  const status = await harness.call("Jobs", { action: "status", job_id: jobId });
  expect(status.text).toMatch(new RegExp("^STOP " + jobId + " "));
}, 20000);

test("background=true returns JOB at once, inherits session state through the prelude, and env overrides snapshot exports", async () => {
  await bash({ command: "export INHERITED=yes; cd /tmp; export TMPDIR=/from-snapshot" });
  const result = await bash({ command: "echo $INHERITED; pwd; echo $TMPDIR", background: true, env: { TMPDIR: "/from-field" } });
  expect(result.text).toMatch(/^JOB job-\d+$/);
  const jobId = (result.data as Record<string, unknown>)["jobId"] as string;
  const output = await harness.call("Jobs", { action: "output", job_id: jobId, wait_s: 1, until: "exit" });
  expect(output.text).toContain("yes\n/tmp\n/from-field");
  const list = await harness.call("Jobs", { action: "list" });
  expect(list.text).toContain(jobId);
  await bash({ command: "cd /; unset INHERITED" });
}, 15000);

test("cwd and env run the command once in a subshell, so the session state does not change", async () => {
  await bash({ command: "cd /tmp; unset ONE" });
  const once = await bash({ command: "pwd; echo $TMPDIR; cd /; export ONE=1", cwd: "/usr", env: { TMPDIR: "/once" } });
  expect(once.text).toBe("/usr\n/once");
  const after = await bash({ command: "pwd; echo one=${ONE:-none}" });
  expect(after.text).toBe("/tmp\none=none");
  expect((once.data as Record<string, unknown>)["cwd"]).toBe("/tmp");
});

test("named shells are independent and restart=true gives a clean shell with a note", async () => {
  await bash({ command: "named=1", shell: "second" });
  const other = await bash({ command: "echo ${named:-none}" });
  expect(other.text).toBe("none");
  const same = await bash({ command: "echo ${named:-none}", shell: "second" });
  expect(same.text).toBe("1");
  const restarted = await bash({ command: "echo ${named:-none}", shell: "second", restart: true });
  expect(restarted.text).toBe("none\n[shell second restarted (restart=true)]");
  expect((restarted.data as Record<string, unknown>)["notes"]).toEqual(["shell second restarted (restart=true)"]);
  const shells = await harness.call("Jobs", { action: "shells" });
  expect(shells.text).toContain("IDLE second pid=");
});

test("a busy shell refuses a second call with code limit while another shell works, and a stop from Jobs ends the foreground command", async () => {
  const started = path.join(harness.root, "busy-started");
  const first = bash({ command: "x=kept; touch " + started + "; " + PY.replace("%s", "30") + "; echo first" });
  await waitUntil(() => fs.existsSync(started));
  const refused = await harness.callError("Bash", { command: "echo second" });
  expect(refused.code).toBe("limit");
  expect(refused.message).toMatch(/^Shell main is running job-\d+\.$/);
  const other = await bash({ command: "echo other", shell: "third" });
  expect(other.text).toBe("other");
  const handed = await first;
  expect(handed.text).toMatch(/^BG job-\d+ after 3s/);
  const jobId = (handed.data as Record<string, unknown>)["jobId"] as string;
  const stopped = await harness.call("Jobs", { action: "stop", job_id: jobId, grace_s: 1 });
  expect(stopped.text).toBe("OK stop " + jobId);
  const status = await harness.call("Jobs", { action: "status", job_id: jobId });
  expect(status.text).toMatch(new RegExp("^STOP " + jobId + " "));
  const alive = await bash({ command: "echo alive" });
  expect(alive.text).toContain("alive");
}, 20000);

test("stdin and stdin_file reach the command, a command reading stdin without input does not hang, and merge_stderr keeps order", async () => {
  expect((await bash({ command: "read -r a; read -r b; echo \"$b-$a\"", stdin: "x\ny\n" })).text).toBe("y-x");
  const file = path.join(harness.root, "in.txt");
  fs.writeFileSync(file, "plik\n");
  expect((await bash({ command: "cat", stdin_file: file })).text).toBe("plik");
  expect((await bash({ command: "cat; echo -n done" })).text).toBe("done");
  expect((await bash({ command: "read -r line; echo \"[$line]\"; cat; echo end" })).text).toBe("[]\nend");
  expect((await bash({ command: "echo a; echo b >&2; echo c", merge_stderr: true })).text).toBe("a\nb\nc");
  expect((await bash({ command: "echo a; echo b >&2; echo c" })).text).toBe("a\nc\nb");
});

test("output options work in the session: filter, context, stderr and summary modes, dedupe and failure header with errors", async () => {
  expect((await bash({ command: "printf 'a\\nWAZNE\\nb\\n'", output_filter: "WAZNE" })).text).toBe("WAZNE");
  expect((await bash({ command: "printf 'a\\nWAZNE\\nb\\n'", output_filter: "WAZNE", filter_context: 1 })).text).toBe("a\nWAZNE\nb");
  expect((await bash({ command: "printf 'x\\nx\\n'" })).text).toBe("x (×2)");
  expect((await bash({ command: "printf 'x\\nx\\n'", dedupe_lines: false })).text).toBe("x\nx");
  expect((await bash({ command: "echo out; echo 'Error: zepsute' >&2", output: "stderr" })).text).toBe("Error: zepsute");
  const summary = await bash({ command: "( echo out; echo 'Error: zepsute' >&2; exit 2 )", output: "summary" });
  expect(summary.text.split("\n")[0]).toMatch(/^EXIT 2 (<0\.1s|\d+\.\ds) errors=1$/);
  const none = await bash({ command: "echo a; echo b; echo c", output: "none" });
  expect(none.text).toMatch(/^OK (<0\.1s|\d+\.\ds) 3L$/);
  const failed = await bash({ command: "echo wyjście; exit 4", quiet_on_success: true });
  expect(failed.text).toMatch(/^EXIT 4 (<0\.1s|\d+\.\ds)\n\[the shell exited;/);
  expect(failed.isError).toBe(true);
  expect((failed.data as Record<string, unknown>)["notes"]).toHaveLength(1);
});

test("invalid UTF-8 output is returned without error, a syntax error is an EXIT result keeping state, and long output is truncated with a marker", async () => {
  const invalid = await bash({ command: "printf 'a\\377\\376b\\n'; echo ok" });
  expect(invalid.isError).toBeUndefined();
  expect(invalid.text).toContain("ok");
  expect(fs.readFileSync((invalid.data as Record<string, unknown>)["stdoutPath"] as string)).toEqual(Buffer.from([0x61, 0xff, 0xfe, 0x62, 0x0a, 0x6f, 0x6b, 0x0a]));
  await bash({ command: "keep=1; cd /tmp" });
  const syntax = await bash({ command: "echo (" });
  expect(syntax.isError).toBe(true);
  expect(syntax.text).toMatch(/^EXIT [1-9]\d* /);
  expect((await bash({ command: "echo $keep; pwd" })).text).toBe("1\n/tmp");
  const long = await bash({ command: "seq 1 5000", max_output_chars: 500 });
  expect((long.data as Record<string, unknown>)["truncated"]).toBe(true);
  expect(long.text).toMatch(/…\[\+\d+L, file=/);
});

test("resource limits run the foreground command in a subshell so the session state survives", async () => {
  await bash({ command: "cd /tmp; export KEEP=1" });
  const limited = await bash({ command: "cd / && export LIMITED=1 && nice", nice: 7 });
  expect(limited.text.split("\n").pop()).toBe("7");
  const memory = await bash({ command: "python3 -c 'x = bytearray(400 * 1024 * 1024)'", max_mem_mb: 200 });
  expect(memory.isError).toBe(true);
  const after = await bash({ command: "pwd; echo keep=$KEEP limited=${LIMITED:-none}" });
  expect(after.text).toBe("/tmp\nkeep=1 limited=none");
}, 20000);

test("the permission gate is consulted with exec side effects and a denial yields code permission without running anything", async () => {
  let seen: { tool: string; input: Record<string, unknown> } | null = null;
  harness.permission = (request) => {
    seen = request;
    return { behavior: "deny", reason: "blocked by rule" };
  };
  const denied = await harness.callError("Bash", { command: "touch " + path.join(harness.root, "never") });
  expect(denied.code).toBe("permission");
  expect(denied.message).toBe("blocked by rule");
  expect(seen).not.toBeNull();
  expect(seen!.tool).toBe("Bash");
  expect(fs.existsSync(path.join(harness.root, "never"))).toBe(false);
  harness.permission = () => ({ behavior: "ask" });
  expect((await harness.callError("Bash", { command: "true" })).code).toBe("permission");
  harness.permission = () => ({ behavior: "allow" });
});

test("a protected directory never becomes the session directory and the job limit warning appears in the handoff hint", async () => {
  const limited = makeHarness("bash-limit", { DANACO_TOOLS_SHELL_JOBS_MAX: "1" });
  const first = await limited.call("Bash", { command: PY.replace("%s", "30"), background: true });
  expect(first.text).toMatch(/^JOB /);
  const refused = await limited.callError("Bash", { command: "true", background: true });
  expect(refused.code).toBe("limit");
  expect(refused.message).toContain("DANACO_TOOLS_SHELL_JOBS_MAX");
  const handed = await limited.call("Bash", { command: PY.replace("%s", "30") });
  expect(handed.text).toContain("Warning: 2 jobs run in the background against the limit 1");
  for (const job of ["job-1", "job-2"]) await limited.call("Jobs", { action: "stop", job_id: job, signal: "KILL", grace_s: 1 });
  const cwdFile = path.join(limited.root, "jobs", "test-" + path.basename(limited.root), "shells", "main", "cwd");
  fs.writeFileSync(cwdFile, "/etc/danaco/secrets");
  const result = await limited.call("Bash", { command: "pwd" });
  expect(result.text).not.toContain("/etc/danaco/secrets");
}, 25000);

test("masked labels, FOLLOW mode waiting for the end, and the aborted call stops the job", async () => {
  const follow = makeHarness("bash-follow", { DANACO_TOOLS_SHELL_FOLLOW: "1" });
  const result = await follow.call("Bash", { command: PY.replace("%s", "5") + "; echo finished", label: "API_TOKEN=abcdefghijklmnop" });
  expect(result.text).toBe("finished\n[job job-1 ran in the background]");
  expect((result.data as Record<string, unknown>)["exitCode"]).toBe(0);
  const list = await follow.call("Jobs", { action: "list" });
  expect(list.text).toContain("[MASKED]");
  expect(list.text).not.toContain("abcdefghijklmnop");
  const cancel = makeHarness("bash-cancel");
  const pending = cancel.call("Bash", { command: PY.replace("%s", "30") });
  await pause(300);
  cancel.abort();
  const cancelled = await pending;
  expect(cancelled.text).toMatch(/^STOP job-1 cancelled by client$/);
  expect((cancelled.data as Record<string, unknown>)["state"]).toBe("stopped");
}, 20000);
