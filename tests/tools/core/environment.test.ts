// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu środowiska rdzenia: kontekst z kontekstu wywołania, katalog tymczasowy,
// identyfikator i katalog sesji oraz filtr zmiennych niosących poświadczenia.

import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import {
  codeCliSessionId,
  commandEnvironment,
  configRoot,
  findSessionDirs,
  isCredentialName,
  ownsSessionDir,
  resolveSessionDir,
  runtimeOf,
  serverEnvironment,
  serverName,
  sessionBases,
  sessionId,
  tempDir,
  writableSessionDir,
} from "../../../src/tools/core/index.ts";
import type { ToolContext } from "../../../src/tools/tool.ts";
import { fakeClock, tempRoot } from "./helpers.ts";

/** Identyfikator UUID sesji głównej w drzewie testowym. */
const UUID_MAIN = "6fc95fa1-8cb7-4cfa-ad5b-443d23f90686";
/** Identyfikator UUID sesji podagenta w drzewie testowym. */
const UUID_SUB = "9c91a0cd-83b1-4cbc-8aa3-2e3e11bda38e";

/** Buduje drzewo sesji głównej i podagenta w katalogu tymczasowym. */
function sessionTree(root: string): { env: Record<string, string>; main: string; sub: string; account: string } {
  const account = join(root, "account");
  mkdirSync(join(account, "config"), { recursive: true });
  const main = join(account, "sessions", "srv", "2026-11-06-6fc95fa1");
  const sub = join(main, "subagents", "2026-11-06-9c91a0cd");
  mkdirSync(sub, { recursive: true });
  return { env: { DANACO_CONFIG_DIR: join(account, "config"), HOME: join(root, "home"), USER: "" }, main, sub, account };
}

test("tempDir, sessionId and configRoot use the environment with the documented fallbacks", () => {
  expect(tempDir({ TMPDIR: "/tmp/x" })).toBe("/tmp/x");
  expect(tempDir({})).not.toBe("");
  expect(sessionId({ DANACO_CODE_CLI_SESSION_ID: "abc" })).toBe("abc");
  expect(sessionId({})).toBe("proces-" + process.ppid);
  expect(configRoot({ DANACO_CONFIG_ROOT: "/cfg" })).toBe("/cfg");
  expect(configRoot({})).toBe("/" + serverName() + "/danaco-config");
  expect(serverName()).not.toContain(".");
});

test("runtimeOf takes the environment, clock, working directory and session from the tool context", () => {
  const clock = fakeClock();
  const env = { DANACO_SESSION: "/elsewhere" };
  const context: ToolContext = {
    config: {} as ToolContext["config"],
    env,
    clock,
    signal: new AbortController().signal,
    cwd: "/w",
    session: { dir: "/s", id: "abc" },
    emit: () => undefined,
    permission: async () => ({ behavior: "allow" }),
  };
  expect(runtimeOf(context)).toEqual({ env, clock, cwd: "/w", sessionDir: "/s", sessionId: "abc" });
});

test("writableSessionDir requires an existing writable directory and ownsSessionDir checks the id suffix", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "2026-11-06-6fc95fa1");
    mkdirSync(session);
    expect(writableSessionDir({ DANACO_SESSION: " " + session + " " })).toBe(session);
    expect(writableSessionDir({ DANACO_SESSION: join(root, "missing") })).toBe("");
    expect(writableSessionDir({})).toBe("");
    const locked = join(root, "locked-00000000");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    if (process.getuid?.() !== 0) expect(writableSessionDir({ DANACO_SESSION: locked })).toBe("");
    chmodSync(locked, 0o700);
    expect(ownsSessionDir(UUID_MAIN, { DANACO_SESSION: session })).toBe(true);
    expect(ownsSessionDir(UUID_SUB, { DANACO_SESSION: session })).toBe(false);
    expect(ownsSessionDir("", { DANACO_SESSION: session })).toBe(true);
    expect(ownsSessionDir(UUID_SUB, { DANACO_SESSION: join(root, "plain") })).toBe(false);
    mkdirSync(join(root, "plain"));
    expect(ownsSessionDir(UUID_SUB, { DANACO_SESSION: join(root, "plain") })).toBe(true);
  } finally {
    cleanup();
  }
});

test("sessionBases lists the config, home and account bases without duplicates or blanks", () => {
  expect(sessionBases({ DANACO_CONFIG_DIR: "/acc/config/", HOME: "/acc", USER: "" })).toEqual(["/acc/sessions"]);
  expect(sessionBases({ DANACO_CONFIG_DIR: "", HOME: "", USER: "jan" })).toEqual(["/" + serverName() + "/danaco-users/sessions/jan"]);
  expect(sessionBases({})).toEqual([]);
});

test("resolveSessionDir finds main, subagent, nested and shallow layouts by the id8 of the session", () => {
  const { root, cleanup } = tempRoot();
  try {
    const tree = sessionTree(root);
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: UUID_MAIN })).toBe(tree.main);
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: UUID_SUB })).toBe(tree.sub);
    const nested = join(tree.sub, "subagents", "2026-11-06-abcdef12");
    mkdirSync(nested, { recursive: true });
    const shallow = join(tree.account, "sessions", "2026-11-06-0badc0de");
    mkdirSync(shallow, { recursive: true });
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: "abcdef12-0000-4000-8000-000000000000" })).toBe(nested);
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: "0badc0de-0000-4000-8000-000000000000" })).toBe(shallow);
    expect(findSessionDirs("6fc95fa1", tree.env)).toEqual([tree.main]);
  } finally {
    cleanup();
  }
});

test("resolveSessionDir prefers an existing DANACO_SESSION, recomputes a stale one and picks the newest match", () => {
  const { root, cleanup } = tempRoot();
  try {
    const tree = sessionTree(root);
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: UUID_SUB, DANACO_SESSION: tree.main })).toBe(tree.main);
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: UUID_SUB, DANACO_SESSION: join(root, "missing") })).toBe(tree.sub);
    const other = join(tree.account, "sessions", "srv2", "2026-11-07-9c91a0cd");
    mkdirSync(other, { recursive: true });
    const past = new Date(Date.now() - 1_000_000);
    utimesSync(tree.sub, past, past);
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: UUID_SUB })).toBe(other);
    expect(resolveSessionDir({ ...tree.env })).toBe("");
    expect(resolveSessionDir({ ...tree.env, DANACO_CODE_CLI_SESSION_ID: "deadbeef-0000-4000-8000-000000000000" })).toBe("");
  } finally {
    cleanup();
  }
});

test("codeCliSessionId accepts only UUID values of the Danaco session variable", () => {
  expect(codeCliSessionId({ DANACO_CODE_CLI_SESSION_ID: " " + UUID_SUB.toUpperCase() + " " })).toBe(UUID_SUB);
  expect(codeCliSessionId({ DANACO_CODE_CLI_SESSION_ID: UUID_MAIN })).toBe(UUID_MAIN);
  expect(codeCliSessionId({ DANACO_CODE_CLI_SESSION_ID: "not-a-uuid" })).toBe("");
  expect(codeCliSessionId({})).toBe("");
});

test("isCredentialName treats whole segments in the tools family and fragments elsewhere", () => {
  expect(isCredentialName("DANACO_TOOLS_CORE_BUDGET_TOKENS")).toBe(false);
  expect(isCredentialName("DANACO_TOOLS_CORE_API_KEY")).toBe(true);
  expect(isCredentialName("MAX_MCP_OUTPUT_TOKENS")).toBe(false);
  expect(isCredentialName("GITHUB_TOKEN")).toBe(true);
  expect(isCredentialName("MY_AUTHOR")).toBe(true);
  expect(isCredentialName("DANACO_TOOLS_WEB_AUTHOR")).toBe(false);
});

test("serverEnvironment and commandEnvironment keep allowed names and drop credentials", () => {
  const source = { DANACO_TOOLS_CORE_X: "1", DANACO_X: "1", DCC_TOOLS_CORE_X: "1", OTHER: "1", PATH: "/bin", LC_ALL: "C", GITHUB_TOKEN: "t", DANACO_MCP_ENVIRONMENT_FILTERED: "1", MAX_MCP_OUTPUT_TOKENS: "9" };
  expect(Object.keys(serverEnvironment(source)).sort()).toEqual(["DANACO_TOOLS_CORE_X", "DANACO_X", "DCC_TOOLS_CORE_X", "LC_ALL", "MAX_MCP_OUTPUT_TOKENS", "PATH"]);
  expect(commandEnvironment(source, { EXTRA: "x" })).toEqual({ PATH: "/bin", LC_ALL: "C", EXTRA: "x" });
});
