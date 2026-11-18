// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klienta danaco-vm: identyfikator zadania, środowisko procesu, kody wyjścia, limit czasu
// i przycięcie długiego wyniku do pliku.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { clipResult, codeCliSessionId, commandEnvironment, isCredentialName, jobId, jobPrefix, outcome, uniquePath } from "../../../src/tools/vm/client.ts";
import type { Call } from "../../../src/tools/vm/types.ts";
import { callTool, installFakeVm, instantClock, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot, textOf } from "./support.ts";
import type { Probe } from "./support.ts";

/** Próbny identyfikator sesji Code CLI w formacie UUID. */
const SESSION = "0123abcd-4567-4890-8abc-def012345678";
/** Katalog tymczasowy bieżącej próby. */
let root = "";
/** Zapis emisji i próśb do bramki bieżącej próby. */
let probe: Probe;

beforeEach(() => {
  root = makeRoot();
  installFakeVm(root);
  probe = { emitted: [], requests: [] };
});

afterEach(() => {
  removeRoot(root);
});

/** Wywołanie operacji exec puli linux dla środowiska prób. */
function callOf(extra: Record<string, string | undefined> = {}): Call {
  return { pool: "linux", operation: "exec", input: {}, ctx: makeContext(root, probe), runtime: makeRuntime(root, extra) };
}

test("the default job comes from the Code CLI session variable and an explicit job wins over it", () => {
  expect(codeCliSessionId({ DANACO_CODE_CLI_SESSION_ID: SESSION })).toBe(SESSION);
  expect(codeCliSessionId({ DANACO_CODE_CLI_SESSION_ID: " " + SESSION.toUpperCase() + " " })).toBe(SESSION);
  expect(codeCliSessionId({ DANACO_CODE_CLI_SESSION_ID: "nope" })).toBe("");
  expect(codeCliSessionId({})).toBe("");
  expect(jobId({}, makeRuntime(root, { DANACO_CODE_CLI_SESSION_ID: SESSION }))).toBe("0123abcd");
  expect(jobId({}, makeRuntime(root, { DANACO_CODE_CLI_SESSION_ID: "raw-value" }))).toBe("raw-valu");
  expect(jobId({ job: "mine" }, makeRuntime(root, { DANACO_CODE_CLI_SESSION_ID: SESSION }))).toBe("mine");
  expect(jobPrefix({}, makeRuntime(root))).toEqual([]);
  expect(jobPrefix({ job: "j1" }, makeRuntime(root))).toEqual(["--zadanie", "j1"]);
  expect(jobId({}, makeRuntime(root, { DANACO_CODE_CLI_SESSION_ID: SESSION, DANACO_TOOLS_VM_JOB_SESSION_CHARS: "4" }))).toBe("0123");
});

test("the command gets --zadanie only when a job is known", async () => {
  const ctx = makeContext(root, probe);
  const withSession = await callTool(makeRegistry(makeRuntime(root, { DANACO_CODE_CLI_SESSION_ID: SESSION })), "VmLinuxStatus", {}, ctx);
  expect(textOf(withSession)).toBe("args: --zadanie 0123abcd linux stan");
  const withoutSession = await callTool(makeRegistry(makeRuntime(root)), "VmLinuxStatus", {}, ctx);
  expect(textOf(withoutSession)).toBe("args: linux stan");
  const explicit = await callTool(makeRegistry(makeRuntime(root, { DANACO_CODE_CLI_SESSION_ID: SESSION })), "VmLinuxStatus", { job: "mine" }, ctx);
  expect(textOf(explicit)).toBe("args: --zadanie mine linux stan");
});

test("the client environment keeps only the system variables and LC_ variables that carry no credentials", () => {
  const env = commandEnvironment({ PATH: "/bin", HOME: "/h", TMPDIR: "/t", LC_TIME: "pl_PL.UTF-8", LC_AUTH: "a", GITHUB_TOKEN: "x", MY_SECRET: "y", API_KEY: "k", DANACO_SESSION: "/s", OTHER: "o", EMPTY: undefined });
  expect(env).toEqual({ PATH: "/bin", HOME: "/h", TMPDIR: "/t", LC_TIME: "pl_PL.UTF-8" });
  expect(isCredentialName("DANACO_TOOLS_VM_BUDGET_TOKENS")).toBe(false);
  expect(isCredentialName("DANACO_TOOLS_VM_API_KEY")).toBe(true);
  expect(isCredentialName("MAX_MCP_OUTPUT_TOKENS")).toBe(false);
  expect(isCredentialName("MY_TOKENS")).toBe(true);
});

test("a non-zero exit code is reported as an error that starts with the exit code and includes stderr", async () => {
  const result = await callTool(makeRegistry(makeRuntime(root)), "VmWindowsExec", { job: "j", command: "fail" }, makeContext(root, probe));
  expect(result.ok && result.value.isError).toBe(true);
  expect(result.ok && result.value.text).toMatch(/^exit code: 3\nargs: --zadanie j windows ssh fail\nboom$/);
  expect(result.ok && (result.value.data as { exitCode: number }).exitCode).toBe(3);
});

test("a missing client is reported as exit code 127 in the result, not as an exception", async () => {
  const result = await callTool(makeRegistry(makeRuntime(root, {}, false)), "VmLinuxStatus", { job: "j" }, makeContext(root, probe));
  expect(result.ok && result.value.isError).toBe(true);
  expect(result.ok && result.value.text).toBe("exit code: 127\ndanaco-vm command not found in PATH");
});

test("exceeding the client time limit kills the client and reports exit code 124 with the limit", async () => {
  const result = await callTool(makeRegistry(makeRuntime(root)), "VmLinuxExec", { job: "j", command: "slow", timeout_s: 1 }, makeContext(root, probe, { behavior: "allow" }, instantClock));
  expect(result.ok && result.value.isError).toBe(true);
  expect(result.ok && result.value.text).toMatch(/^exit code: 124\n/);
  expect(result.ok && result.value.text).toContain("client time limit exceeded (61 s)");
});

test("outcome returns exit code 0 for empty output and the plain output otherwise", () => {
  const call = callOf();
  expect(outcome(call, { code: 0, output: "" }, "x")).toEqual({ text: "exit code: 0", failed: false, exitCode: 0 });
  expect(outcome(call, { code: 0, output: "ok\n\n" }, "x")).toEqual({ text: "ok", failed: false, exitCode: 0 });
  expect(outcome(call, { code: 2, output: "bad" }, "x")).toEqual({ text: "exit code: 2\nbad", failed: true, exitCode: 2 });
});

test("long results are truncated to RESULT_LIMIT and saved whole to unique files in TMPDIR", () => {
  const call = callOf({ DANACO_TOOLS_VM_RESULT_LIMIT: "100" });
  const text = "x".repeat(110);
  const first = clipResult(text, call, "exec");
  const second = clipResult(text, call, "exec");
  expect(first).toMatch(/^x{100}\n\[result truncated to 100 characters; full text: .+\]$/);
  const pathOf = (clipped: string) => /full text: (.+)\]$/.exec(clipped)![1]!;
  expect(pathOf(first)).not.toBe(pathOf(second));
  expect(pathOf(first).startsWith(root)).toBe(true);
  expect(readFileSync(pathOf(first), "utf8")).toBe(text);
  expect(clipResult("short", call, "exec")).toBe("short");
  const unwritable = callOf({ DANACO_TOOLS_VM_RESULT_LIMIT: "100", TMPDIR: root + "/missing/dir" });
  expect(clipResult(text, unwritable, "exec")).toBe("x".repeat(100) + "\n[result truncated; saving the full text failed]");
});

test("a long client output goes through the same truncation in a tool call", async () => {
  const result = await callTool(makeRegistry(makeRuntime(root, { DANACO_TOOLS_VM_RESULT_LIMIT: "500" })), "VmLinuxExec", { job: "j", command: "big" }, makeContext(root, probe));
  expect(result.ok && result.value.text).toContain("[result truncated to 500 characters; full text: ");
  expect(result.ok && result.value.text!.split("\n")[0]!.length).toBeLessThanOrEqual(500);
});

test("unique paths use the configured TMPDIR, the pool, the label and a random suffix", () => {
  const runtime = makeRuntime(root);
  const a = uniquePath(runtime, instantClock, "linux", "screenshot", "png");
  const b = uniquePath(runtime, instantClock, "linux", "screenshot", "png");
  expect(a).toMatch(new RegExp("^" + root.replaceAll("/", "\\/") + "\\/danaco-vm-linux-screenshot-\\d+-[0-9a-f]{8}\\.png$"));
  expect(a).not.toBe(b);
  expect(existsSync(a)).toBe(false);
});
