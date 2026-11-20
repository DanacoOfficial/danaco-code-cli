// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy ustawień i ochrony podsystemu shell: wartości domyślne grupy, katalog zadań, sufit
// czekania, ścieżki chronione, maskowanie i środowisko polecenia.

import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { checkPath, commandEnvironment, isCredentialName, isProtected, mask } from "../../../src/tools/shell/guard.ts";
import { FOREGROUND_S, TOOLS_SHELL, WAIT_MAX_S, jobsDirectory, readShellSettings, waitCeilingSeconds } from "../../../src/tools/shell/settings.ts";
import { groupNames } from "../../../src/config/index.ts";
import { tempDir } from "./helpers.ts";

/** Ustawienia z wartościami domyślnymi. */
const settings = readShellSettings({});

test("settings defaults match the original program and every variable belongs to the TOOLS_SHELL group", () => {
  expect(FOREGROUND_S).toBe(3);
  expect(WAIT_MAX_S).toBe(3);
  expect(settings.JOBS_MAX).toBe(8);
  expect(settings.JOBS_KEEP_DAYS).toBe(2);
  expect(settings.JOBS_STALL_S).toBe(300);
  expect(settings.OUTPUT_MAX_CHARS).toBe(4000);
  expect(settings.RESULT_MAX_CHARS).toBe(10000);
  expect(settings.TIMEOUT_MAX_S).toBe(86400);
  expect(settings.TERM_GRACE_S).toBe(5);
  expect(settings.ENV_ALLOWED).toEqual(["DANACO_SESSION", "TMPDIR"]);
  expect(groupNames(TOOLS_SHELL)[0]).toBe("DANACO_CODE_CLI_TOOLS_SHELL");
  expect(groupNames(TOOLS_SHELL)).toContain("DANACO_TOOLS_SHELL_JOBS_MAX");
  expect(readShellSettings({ DANACO_TOOLS_SHELL_JOBS_MAX: "3" }).JOBS_MAX).toBe(3);
});

test("jobsDirectory uses JOBS_DIR when set and otherwise TMPDIR/danaco-tools/shell-jobs", () => {
  expect(jobsDirectory(readShellSettings({ DANACO_TOOLS_SHELL_JOBS_DIR: "/x/jobs" }), {})).toBe("/x/jobs");
  expect(jobsDirectory(settings, { TMPDIR: "/tmp/t" })).toBe("/tmp/t/danaco-tools/shell-jobs");
});

test("waitCeilingSeconds lets JOBS_WAIT_MAX_S only shorten the three second rule", () => {
  expect(waitCeilingSeconds(settings)).toBe(3);
  expect(waitCeilingSeconds(readShellSettings({ DANACO_TOOLS_SHELL_JOBS_WAIT_MAX_S: "1" }))).toBe(1);
  expect(waitCeilingSeconds(readShellSettings({ DANACO_TOOLS_SHELL_JOBS_WAIT_MAX_S: "30" }))).toBe(3);
});

test("isProtected flags paths under protected roots or with protected segments, also through symlinks", () => {
  const root = tempDir("guard");
  const custom = readShellSettings({ DANACO_TOOLS_SHELL_PROTECTED_PATHS: path.join(root, "secrets") });
  fs.mkdirSync(path.join(root, "secrets"));
  fs.symlinkSync(path.join(root, "secrets"), path.join(root, "link"));
  expect(isProtected(path.join(root, "secrets", "key"), custom, {})).toBe(true);
  expect(isProtected(path.join(root, "link", "key"), custom, {})).toBe(true);
  expect(isProtected(path.join(root, "open"), custom, {})).toBe(false);
  expect(isProtected(path.join(root, "secrets", "..hidden", "key"), custom, {})).toBe(true);
  expect(isProtected(path.join(root, "secrets", ".."), custom, {})).toBe(false);
  expect(isProtected("/home/user/.ssh/id_rsa", settings, {})).toBe(true);
  expect(isProtected("/etc/danaco/secrets/x", settings, {})).toBe(true);
  expect(checkPath(path.join(root, "open"), custom, {})).toBe(path.join(root, "open"));
  let code = "";
  try {
    checkPath(path.join(root, "secrets", "key"), custom, {});
  } catch (failure) {
    code = (failure as { code: string }).code;
  }
  expect(code).toBe("protected_path");
});

test("mask hides private keys, authorization headers, bearer tokens, known tokens, URL passwords, CLI secrets and credential pairs", () => {
  expect(mask("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----")).toBe("[MASKED]");
  expect(mask("Authorization: Bearer abcdefghijklmnop")).toBe("Authorization: [MASKED]");
  expect(mask("use bearer abcdefghijkl now")).toBe("use bearer [MASKED] now");
  expect(mask("token ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456")).toBe("token [MASKED]");
  expect(mask("https://user:pass123@host/path")).toBe("https://user:[MASKED]@host/path");
  expect(mask("cli --password=supersecret run")).toBe("cli --password=[MASKED] run");
  expect(mask("mysql -u root -pSuperSecret db")).toBe("mysql -u root -p[MASKED] db");
  expect(mask("x-api-key: abcdef123456")).toBe("x-api-key: [MASKED]");
  expect(mask("API_TOKEN=abcdefghijkl")).toBe("API_TOKEN=[MASKED]");
  expect(mask("API_TOKEN=short")).toBe("API_TOKEN=short");
  expect(mask("TOKEN_FILE=/etc/secrets/token.txt")).toBe("TOKEN_FILE=/etc/secrets/token.txt");
  expect(mask("")).toBe("");
});

test("isCredentialName blocks fragments anywhere except whole segments in the tools family, and commandEnvironment keeps only the system set", () => {
  expect(isCredentialName("MY_TOKEN")).toBe(true);
  expect(isCredentialName("DANACO_TOOLS_BUDGET_TOKENS")).toBe(false);
  expect(isCredentialName("DANACO_TOOLS_API_KEY")).toBe(true);
  expect(isCredentialName("MAX_MCP_OUTPUT_TOKENS")).toBe(false);
  const env = commandEnvironment({ PATH: "/bin", HOME: "/h", SECRET_X: "1", LC_ALL: "C", RANDOM_VAR: "2", TMPDIR: "/old" }, { TMPDIR: "/new", DANACO_CODE_CLI_SESSION_ID: "s" }, ["RANDOM_VAR", "SECRET_X"], { EXTRA: "e" });
  expect(env).toEqual({ PATH: "/bin", HOME: "/h", LC_ALL: "C", TMPDIR: "/new", DANACO_CODE_CLI_SESSION_ID: "s", RANDOM_VAR: "2", EXTRA: "e" });
});
