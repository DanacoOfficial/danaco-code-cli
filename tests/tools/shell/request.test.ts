// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy żądania powłoki: walidacja pól, zakaz poleceń czekających, pole env, katalog roboczy,
// limity zasobów i wyrażenie postępu.

import { afterAll, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { ToolError } from "../../../src/tools/tool.ts";
import { cappedLimit, parseShellRequest, waitingCommand } from "../../../src/tools/shell/request.ts";
import { closeRuntimes, runtimeFor } from "../../../src/tools/shell/state.ts";
import { makeHarness } from "./helpers.ts";

/** Zestaw testowy z osobnym katalogiem i sesją. */
const harness = makeHarness("request");
/** Środowisko wykonawcze sesji testowej. */
const runtime = runtimeFor(harness.context);

afterAll(async () => {
  await closeRuntimes();
});

/** Zwraca błąd narzędzia zgłoszony przy odczycie żądania. */
function failure(input: Record<string, unknown>): ToolError {
  try {
    parseShellRequest(input, runtime);
  } catch (error) {
    if (error instanceof ToolError) return error;
    throw error;
  }
  throw new Error("expected a ToolError");
}

test("waiting commands are detected in command position, after sudo or nohup, in subshells and pipelines, but not inside words", () => {
  for (const command of ["sleep 1", "echo a && sleep 2", "cd /tmp; wait", "sudo sleep 1", "( sleep 1 )", "x=$(sleep 1)", "watch ls", "tail -f plik.log", "tail -n 5 -F plik.log", "tail --follow plik", "read -t 5 linia", "usleep 100", "Start-Sleep -Seconds 2", "nohup sleep 3"])
    expect(waitingCommand(command)).not.toBeNull();
  for (const command of ["echo sleep", "sleepy", "tail -n 5 plik", "read line", "ls && echo wait-for-it", "python3 -c 'import time; time.sleep(1)'"])
    expect(waitingCommand(command)).toBeNull();
  expect(waitingCommand("tail -f x")).toBe("tail");
});

test("a waiting command is refused in the foreground with code denied and accepted with background=true", () => {
  const error = failure({ command: "sleep 1" });
  expect(error.code).toBe("denied");
  expect(error.message).toContain("`sleep`");
  expect(error.hint).toContain("background=true");
  expect(parseShellRequest({ command: "sleep 1", background: true }, runtime).background).toBe(true);
  expect(parseShellRequest({ command: "sleep 1", run_in_background: true }, runtime).background).toBe(true);
});

test("command is required, trimmed, limited in length and cannot contain NUL", () => {
  expect(failure({}).code).toBe("invalid_argument");
  expect(failure({ command: "   " }).message).toContain("1 to 100000 characters");
  expect(failure({ command: "echo \u0000" }).message).toContain("NUL");
  expect(parseShellRequest({ command: "  echo hi  " }, runtime).command).toBe("echo hi");
});

test("timeout in milliseconds is rounded up to seconds and timeout_s above the ceiling is refused", () => {
  expect(parseShellRequest({ command: "true", timeout: 1500 }, runtime).timeoutS).toBe(2);
  expect(parseShellRequest({ command: "true", timeout: 1 }, runtime).timeoutS).toBe(1);
  expect(parseShellRequest({ command: "true", timeout_s: 86400 }, runtime).timeoutS).toBe(86400);
  expect(parseShellRequest({ command: "true" }, runtime).timeoutS).toBe(0);
  expect(failure({ command: "true", timeout_s: 86401 }).code).toBe("invalid_argument");
});

test("shell name must match the pattern and defaults to main; stdin is limited and stdin_file must exist outside protected paths", () => {
  expect(parseShellRequest({ command: "true" }, runtime).shell).toBe("main");
  expect(parseShellRequest({ command: "true", shell: "second-1" }, runtime).shell).toBe("second-1");
  expect(failure({ command: "true", shell: "bad name" }).message).toContain("[A-Za-z0-9_-]{1,32}");
  expect(failure({ command: "true", stdin: "x".repeat(1000001) }).message).toContain("stdin");
  expect(failure({ command: "true", stdin_file: path.join(harness.root, "missing") }).code).toBe("not_found");
  expect(failure({ command: "true", stdin_file: "/etc/danaco/secrets/key" }).code).toBe("protected_path");
  const input = path.join(harness.root, "in.txt");
  fs.writeFileSync(input, "data");
  expect(parseShellRequest({ command: "cat", stdin_file: input, stdin: "abc" }, runtime).stdinFile).toBe(input);
});

test("env accepts only allow-listed non-credential names with string values and rejects everything else", () => {
  expect(parseShellRequest({ command: "true", env: { TMPDIR: "/tmp/x" } }, runtime).extraEnv).toEqual({ TMPDIR: "/tmp/x" });
  expect(failure({ command: "true", env: "x" }).message).toContain("object");
  expect(failure({ command: "true", env: { "1BAD": "x" } }).message).toContain("[A-Za-z_][A-Za-z0-9_]*");
  const credential = failure({ command: "true", env: { MY_TOKEN: "x" } });
  expect(credential.code).toBe("invalid_argument");
  expect(credential.hint).toContain("0600");
  expect(failure({ command: "true", env: { OTHER: "x" } }).message).toContain("DANACO_TOOLS_SHELL_ENV_ALLOWED");
  expect(failure({ command: "true", env: { TMPDIR: 5 } }).message).toContain("string");
  expect(failure({ command: "true", env: { TMPDIR: "x".repeat(4097) } }).message).toContain("4096");
});

test("cwd expands ~, resolves relative paths against the session directory, and rejects missing or protected directories", () => {
  const sub = path.join(harness.root, "sub");
  fs.mkdirSync(sub);
  expect(parseShellRequest({ command: "true", cwd: sub }, runtime).cwd).toBe(sub);
  expect(parseShellRequest({ command: "true", cwd: sub }, runtime).oneOffCwd).toBe(true);
  expect(parseShellRequest({ command: "true" }, runtime).oneOffCwd).toBe(false);
  expect(failure({ command: "true", cwd: path.join(harness.root, "nope") }).code).toBe("not_found");
  expect(failure({ command: "true", cwd: "/etc/danaco/secrets" }).code).toBe("protected_path");
  expect(parseShellRequest({ command: "true", cwd: "~" }, runtime).cwd).toBe(process.env["HOME"] ?? "");
});

test("label falls back to the first 80 characters of description and resource limits are capped by administrator variables", () => {
  expect(parseShellRequest({ command: "true", description: "d".repeat(100) }, runtime).label).toBe("d".repeat(80));
  expect(parseShellRequest({ command: "true", label: "L", description: "D" }, runtime).label).toBe("L");
  expect(cappedLimit(500, 200)).toBe(200);
  expect(cappedLimit(100, 200)).toBe(100);
  expect(cappedLimit(0, 200)).toBe(200);
  expect(cappedLimit(300, 0)).toBe(300);
  const limited = makeHarness("limits", { DANACO_TOOLS_SHELL_LIMIT_MEM_MB: "64", DANACO_TOOLS_SHELL_LIMIT_CPU_S: "2" });
  const request = parseShellRequest({ command: "true", max_mem_mb: 1000, max_cpu_s: 1, nice: 3 }, runtimeFor(limited.context));
  expect(request.limits).toEqual({ max_mem_mb: 64, max_cpu_s: 1, nice: 3 });
  expect(failure({ command: "true", nice: 20 }).code).toBe("invalid_argument");
});

test("output options honour output, tail, max_output_chars, dedupe_lines, filter_context and reject invalid output_filter", () => {
  expect(parseShellRequest({ command: "true" }, runtime).options.mode).toBe("auto");
  expect(parseShellRequest({ command: "true", tail: true }, runtime).options.mode).toBe("tail");
  expect(parseShellRequest({ command: "true", tail: true, output: "head" }, runtime).options.mode).toBe("head");
  expect(parseShellRequest({ command: "true", max_output_chars: 10 }, runtime).options.limit).toBe(10);
  expect(parseShellRequest({ command: "true" }, runtime).options.limit).toBe(4000);
  expect(parseShellRequest({ command: "true", dedupe_lines: false }, runtime).options.repeats).toBe(false);
  expect(parseShellRequest({ command: "true", output_filter: "x", filter_context: 2 }, runtime).options.context).toBe(2);
  expect(failure({ command: "true", output_filter: "(" }).code).toBe("invalid_argument");
  expect(failure({ command: "true", max_output_chars: 10001 }).code).toBe("invalid_argument");
});

test("progress_regex is validated, falls back to the variable only when valid, and notify defaults to JOBS_NOTIFY", () => {
  expect(parseShellRequest({ command: "true", progress_regex: "(\\d+)%" }, runtime).progressRegex).toBe("(\\d+)%");
  const bad = failure({ command: "true", progress_regex: "(" });
  expect(bad.message).toContain("progress_regex");
  expect(parseShellRequest({ command: "true" }, runtime).progressRegex).toBe("");
  const withVariable = makeHarness("progress", { DANACO_TOOLS_SHELL_PROGRESS_REGEX: "(\\d+)%", DANACO_TOOLS_SHELL_JOBS_NOTIFY: "error" });
  const configured = runtimeFor(withVariable.context);
  expect(parseShellRequest({ command: "true" }, configured).progressRegex).toBe("(\\d+)%");
  expect(parseShellRequest({ command: "true" }, configured).notify).toBe("error");
  expect(parseShellRequest({ command: "true", notify: "none" }, configured).notify).toBe("none");
  const invalidVariable = makeHarness("progress-bad", { DANACO_TOOLS_SHELL_PROGRESS_REGEX: "(" });
  expect(parseShellRequest({ command: "true" }, runtimeFor(invalidVariable.context)).progressRegex).toBe("");
  expect(parseShellRequest({ command: "true" }, runtime).notify).toBe("exit");
});

test("foreground commands are refused with code disabled when FOREGROUND is off", () => {
  const disabled = makeHarness("disabled", { DANACO_TOOLS_SHELL_FOREGROUND: "0" });
  const off = runtimeFor(disabled.context);
  let code = "";
  try {
    parseShellRequest({ command: "true" }, off);
  } catch (error) {
    code = (error as ToolError).code;
  }
  expect(code).toBe("disabled");
  expect(parseShellRequest({ command: "true", background: true }, off).background).toBe(true);
});
