// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pól wejścia podsystemu vm: pola tekstowe, liczbowe i logiczne, ścieżki klienta oraz
// kontrola ścieżek chronionych po stronie serwera.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { boolArg, intArg, pathArg, serverPath, textArg } from "../../../src/tools/vm/arguments.ts";
import { checkServerPath, isProtected } from "../../../src/tools/vm/guard.ts";
import { ToolError } from "../../../src/tools/tool.ts";
import { callTool, installFakeVm, makeContext, makeRegistry, makeRoot, makeRuntime, removeRoot } from "./support.ts";
import type { Probe } from "./support.ts";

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

/** Kod i komunikat błędu narzędzia; `none` bez błędu, `other` dla błędu innego rodzaju. */
function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof ToolError ? error.code + ": " + error.message : "other";
  }
  return "none";
}

test("text fields treat missing and empty values as absent, require when asked and enforce type and length", () => {
  expect(textArg({}, "a", 10)).toBe("");
  expect(textArg({ a: "" }, "a", 10)).toBe("");
  expect(textArg({ a: null }, "a", 10)).toBe("");
  expect(textArg({ a: "x" }, "a", 10)).toBe("x");
  expect(codeOf(() => textArg({}, "a", 10, true))).toBe("invalid_argument: field a is required");
  expect(codeOf(() => textArg({ a: 5 }, "a", 10))).toBe("invalid_argument: field a must be a string");
  expect(codeOf(() => textArg({ a: "abcdef" }, "a", 3))).toContain("may have at most 3 characters; got 6");
});

test("integer fields accept integers and digit strings within range and reject booleans, fractions and out-of-range values", () => {
  expect(intArg({}, "n", null, 0, 10)).toBeNull();
  expect(intArg({}, "n", 4, 0, 10)).toBe(4);
  expect(intArg({ n: 7 }, "n", null, 0, 10)).toBe(7);
  expect(intArg({ n: " 7 " }, "n", null, 0, 10)).toBe(7);
  expect(intArg({ n: "-3" }, "n", null, -5, 10)).toBe(-3);
  expect(intArg({ n: null }, "n", 4, 0, 10)).toBeNull();
  for (const bad of [true, 1.5, 11, -1, "abc"]) expect(codeOf(() => intArg({ n: bad }, "n", null, 0, 10))).toBe("invalid_argument: field n must be an integer from 0 to 10");
});

test("boolean fields accept only true or false", () => {
  expect(boolArg({}, "f")).toBe(false);
  expect(boolArg({}, "f", true)).toBe(true);
  expect(boolArg({ f: true }, "f")).toBe(true);
  expect(codeOf(() => boolArg({ f: "yes" }, "f"))).toBe("invalid_argument: field f must be true or false");
});

test("client paths must be non-empty strings that do not start with a dash", () => {
  expect(pathArg("a/b", "p")).toBe("a/b");
  expect(codeOf(() => pathArg("", "p"))).toBe("invalid_argument: field p must contain non-empty strings");
  expect(codeOf(() => pathArg(3, "p"))).toBe("invalid_argument: field p must contain non-empty strings");
  expect(codeOf(() => pathArg("--flag", "p"))).toBe("invalid_argument: field p: a path must not start with „-”");
});

test("server paths inside protected roots, protected segments, env files and system trees are refused", () => {
  const secret = join(root, "secret");
  mkdirSync(secret);
  const env = { DANACO_TOOLS_FILES_PATHS_PROTECTED: secret + "::" + join(root, "other") };
  expect(isProtected(join(secret, "a.png"), env, root)).toBe(true);
  expect(isProtected(secret, env, root)).toBe(true);
  expect(isProtected(join(root, "other", "x"), env, root)).toBe(true);
  expect(isProtected(join(root, "out"), env, root)).toBe(false);
  expect(isProtected("out", env, root)).toBe(false);
  expect(isProtected(join(root, ".ssh", "id"), {}, root)).toBe(true);
  expect(isProtected(join(root, ".gnupg"), {}, root)).toBe(true);
  expect(isProtected(join(root, ".sekrety", "k"), {}, root)).toBe(true);
  expect(isProtected(join(root, ".env"), {}, root)).toBe(true);
  expect(isProtected(join(root, ".env.local"), {}, root)).toBe(true);
  expect(isProtected(join(root, "prod.env"), {}, root)).toBe(true);
  expect(isProtected(join(root, ".env.example"), {}, root)).toBe(false);
  expect(isProtected("/root/x", {}, root)).toBe(true);
  expect(isProtected("/etc/shadow", {}, root)).toBe(true);
  expect(isProtected("/etc/gshadow-", {}, root)).toBe(true);
  expect(isProtected("", {}, root)).toBe(true);
  expect(isProtected("a\0b", {}, root)).toBe(true);
  expect(codeOf(() => checkServerPath(join(secret, "a"), "target_dir", env, root))).toBe("invalid_argument: field target_dir: protected path, access denied by policy");
  expect(codeOf(() => serverPath("--x", "target_dir", "write", env, root))).toContain("invalid_argument");
  expect(serverPath(join(root, "out"), "target_dir", "write", env, root)).toBe(join(root, "out"));
});

test("a symlink pointing into a protected root is refused through its resolved form", () => {
  const secret = join(root, "secret");
  mkdirSync(secret);
  symlinkSync(secret, join(root, "link"));
  expect(isProtected(join(root, "link", "file.txt"), { DANACO_TOOLS_FILES_PATHS_PROTECTED: secret }, root)).toBe(true);
});

test("upload, get, render fetch, sheet and screenshot refuse protected server paths before running the client", async () => {
  const secret = join(root, "secret");
  mkdirSync(secret);
  const registry = makeRegistry(makeRuntime(root, { DANACO_TOOLS_FILES_PATHS_PROTECTED: secret }));
  const ctx = makeContext(root, probe);
  const cases: [string, Record<string, unknown>, string][] = [
    ["VmLinuxUpload", { source_dir: secret }, "source_dir"],
    ["VmLinuxGet", { paths: ["a.txt"], target_dir: secret }, "target_dir"],
    ["VmDesignStudioRender", { fetch_id: "r1", target_dir: secret }, "target_dir"],
    ["VmDesignStudioSheet", { target: join(secret, "a.png") }, "target"],
    ["VmWindowsScreenshot", { path: join(secret, "a.png") }, "path"],
  ];
  for (const [name, input, field] of cases) {
    const result = await callTool(registry, name, input, ctx);
    expect(!result.ok && result.error.code).toBe("invalid_argument");
    expect(!result.ok && result.error.message).toContain("field " + field + ": protected path");
  }
  const allowed = join(root, "out");
  mkdirSync(allowed);
  const get = await callTool(registry, "VmLinuxGet", { paths: ["a.txt"], target_dir: allowed }, ctx);
  expect(get.ok && get.value.text).toContain("linux pobierz a.txt --do " + allowed);
  const upload = await callTool(registry, "VmLinuxUpload", { source_dir: allowed }, ctx);
  expect(upload.ok && upload.value.text).toContain("linux przeslij " + allowed);
});

test("fields outside the schema and schema range violations are rejected as invalid_argument before the handler runs", async () => {
  const registry = makeRegistry(makeRuntime(root));
  const ctx = makeContext(root, probe);
  const unknown = await callTool(registry, "VmLinuxExec", { command: "x", unknown_field: 1 }, ctx);
  expect(!unknown.ok && unknown.error.code).toBe("invalid_argument");
  const missing = await callTool(registry, "VmLinuxExec", {}, ctx);
  expect(!missing.ok && missing.error.code).toBe("invalid_argument");
  const range = await callTool(registry, "VmLinuxExec", { command: "x", timeout_s: 0 }, ctx);
  expect(!range.ok && range.error.code).toBe("invalid_argument");
  const empty = await callTool(registry, "VmLinuxGet", { paths: [], target_dir: "/t" }, ctx);
  expect(!empty.ok && empty.error.code).toBe("invalid_argument");
  expect(probe.emitted).toEqual([]);
});

test("studio and android profiles are translated to client values and unknown ones are rejected", async () => {
  const registry = makeRegistry(makeRuntime(root));
  const ctx = makeContext(root, probe);
  const studio = await callTool(registry, "VmDesignStudioStatus", { job: "j", profile: "graphics" }, ctx);
  expect(studio.ok && studio.value.text).toContain("args: --zadanie j design-studio stan --profil grafika");
  const bad = await callTool(registry, "VmDesignStudioStatus", { job: "j", profile: "music" }, ctx);
  expect(!bad.ok && bad.error.code).toBe("invalid_argument");
  const android = await callTool(registry, "VmAndroidStart", { job: "j", profile: "tablet", wait_s: 5 }, ctx);
  expect(android.ok && android.value.text).toContain("args: --zadanie j android start --czekaj 5 --profil tablet");
  const badAndroid = await callTool(registry, "VmAndroidStart", { job: "j", profile: "watch" }, ctx);
  expect(!badAndroid.ok && badAndroid.error.code).toBe("invalid_argument");
  const phone = await callTool(registry, "VmAndroidStart", { job: "j" }, ctx);
  expect(phone.ok && phone.value.text).toBe("args: --zadanie j android start");
});
