// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy polityki ścieżek rdzenia: postać kanoniczna, lista chroniona, guard sekretów,
// kontrola ścieżki z dziennikiem bezpieczeństwa oraz wzorce wykluczeń.

import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  audit,
  auditFile,
  canonical,
  checkPath,
  exclusionGlobs,
  filterPaths,
  guardStatus,
  installSecretsGuard,
  isProtected,
  isUnder,
  partitionPaths,
  PolicyDenied,
  protectedEntries,
  protectedRoots,
} from "../../../src/tools/core/index.ts";
import type { CoreRuntime, SecretsGuard } from "../../../src/tools/core/index.ts";
import { tempRoot, testRuntime } from "./helpers.ts";

/** Guard próbny z orzeczeniem podanym funkcją. */
function fakeGuard(secret: (path: string, cwd: string) => boolean = () => false): SecretsGuard {
  return { file: "/fake/secrets_guard.py", secretPath: secret };
}

/** Czyta zdarzenia dziennika; brak pliku daje pustą listę. */
function events(path: string): Record<string, unknown>[] {
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>) : [];
}

/** Buduje drzewo testowe: katalog jawny, chroniony i dowiązania do chronionego. */
function tree(root: string): CoreRuntime {
  mkdirSync(join(root, "ok"));
  writeFileSync(join(root, "ok", "file.txt"), "jawny");
  mkdirSync(join(root, "private"));
  writeFileSync(join(root, "private", "data.txt"), "tajne");
  symlinkSync(join(root, "private"), join(root, "innocent"));
  symlinkSync(join(root, "private", "data.txt"), join(root, "file-link.txt"));
  return testRuntime(root, { DANACO_TOOLS_FILES_PATHS_PROTECTED: join(root, "private"), DANACO_TOOLS_CORE_AUDIT_FILE: join(root, "audit.jsonl") });
}

/** Czy `checkPath` odmawia dla ścieżki. */
function denied(runtime: CoreRuntime, path: unknown, cwd?: string): boolean {
  try {
    checkPath("read", path, cwd, "", runtime);
    return false;
  } catch (failure) {
    expect(failure).toBeInstanceOf(PolicyDenied);
    return true;
  }
}

beforeEach(() => installSecretsGuard(null, "test: no module"));

test("checkPath returns the resolved path for an allowed file and denies protected directories, files and missing children", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = tree(root);
    expect(checkPath("read", join(root, "ok", "file.txt"), undefined, "", runtime)).toBe(join(root, "ok", "file.txt"));
    expect(denied(runtime, join(root, "private"))).toBe(true);
    expect(denied(runtime, join(root, "private", "data.txt"))).toBe(true);
    expect(denied(runtime, join(root, "private", "missing", "new.txt"))).toBe(true);
  } finally {
    cleanup();
  }
});

test("dot-dot, symlinks and relative paths resolving into a protected tree are denied while siblings stay open", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = tree(root);
    expect(denied(runtime, join(root, "ok", "..", "private", "data.txt"))).toBe(true);
    expect(denied(runtime, join(root, "ok", "..", "ok", "file.txt"))).toBe(false);
    expect(denied(runtime, join(root, "innocent"))).toBe(true);
    expect(denied(runtime, join(root, "innocent", "data.txt"))).toBe(true);
    expect(denied(runtime, join(root, "file-link.txt"))).toBe(true);
    expect(denied(runtime, "../private/data.txt", join(root, "ok"))).toBe(true);
    expect(denied(runtime, "private", root)).toBe(true);
    expect(denied(runtime, "file.txt", join(root, "ok"))).toBe(false);
  } finally {
    cleanup();
  }
});

test("invalid paths are denied and treated as protected, and the error carries the protected_path code", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = tree(root);
    for (const value of ["", "   ", "a\u0000b", null, 5]) {
      expect(denied(runtime, value)).toBe(true);
      expect(isProtected(value, undefined, runtime)).toBe(true);
    }
    expect(new PolicyDenied().message).toBe("Protected path: access denied by policy.");
    expect(new PolicyDenied("x").message).toBe("x");
    expect(new PolicyDenied().code).toBe("protected_path");
    expect(() => canonical("", root, {})).toThrow("Path is empty or contains a zero byte.");
  } finally {
    cleanup();
  }
});

test("canonical returns the lexical and resolved forms with ~, relative segments and symlinks applied", () => {
  const { root, cleanup } = tempRoot();
  try {
    symlinkSync(root, join(root, "link"));
    expect(canonical("link/../link/file", root, {})).toEqual([join(root, "link", "file"), join(root, "file")]);
    expect(canonical("sub//x", "/base", {})[0]).toBe("/base/sub/x");
    expect(canonical("~/z", "/base", { HOME: "/home/jan" })[0]).toBe("/home/jan/z");
  } finally {
    cleanup();
  }
});

test("isUnder respects segment boundaries and the root directory covers everything", () => {
  expect(isUnder("/a/b", "/")).toBe(true);
  expect(isUnder("/a/b", "/a/")).toBe(true);
  expect(isUnder("/a", "/a")).toBe(true);
  expect(isUnder("/a/b/c", "/a/b")).toBe(true);
  expect(isUnder("/ab", "/a")).toBe(false);
  expect(isUnder("/b/a", "/a")).toBe(false);
});

test("protected entries are split on colons, trimmed, joined with cwd and normalised with ~ and dot-dot", () => {
  const { root, cleanup } = tempRoot();
  try {
    expect(protectedEntries({})).toEqual([]);
    expect(protectedEntries({ DANACO_TOOLS_FILES_PATHS_PROTECTED: "a: b : :c d" })).toEqual(["a", " b ", "c d"]);
    const relative = testRuntime(root, { DANACO_TOOLS_FILES_PATHS_PROTECTED: "rel/dir" });
    expect(protectedRoots(relative)).toContain(join(root, "rel", "dir"));
    expect(isProtected(join(root, "rel", "dir", "x"), undefined, relative)).toBe(true);
    expect(isProtected("/elsewhere/rel/dir/x", undefined, relative)).toBe(false);
    const roots = protectedRoots(testRuntime(root, { DANACO_TOOLS_FILES_PATHS_PROTECTED: "~/protected-tree:/srv/a/../b" }));
    expect(roots).toContain(join(root, "home", "protected-tree"));
    expect(roots).toContain("/srv/b");
  } finally {
    cleanup();
  }
});

test("the fallback list protects .gnupg, .ssh, .sekrety, env files, /root and system password files", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { DANACO_TOOLS_CORE_AUDIT_FILE: join(root, "audit.jsonl") });
    for (const segment of [".sekrety", ".ssh", ".gnupg"]) expect(isProtected(join(root, "ok", segment, "x"), undefined, runtime)).toBe(true);
    expect(isProtected(join(root, "ok", "file.txt"), undefined, runtime)).toBe(false);
    for (const name of [".env", "prod.env", ".env.local"]) expect(isProtected(join(root, name), undefined, runtime)).toBe(true);
    for (const name of [".env.example", ".env.sample", ".env.template", "environment.txt"]) expect(isProtected(join(root, name), undefined, runtime)).toBe(false);
    for (const path of ["/root", "/root/notes.txt", "/etc/shadow", "/etc/shadow-", "/etc/gshadow"]) expect(isProtected(path, undefined, runtime)).toBe(true);
    expect(isProtected("/rootless/file.txt", undefined, runtime)).toBe(false);
    expect(guardStatus(runtime)).toEqual({ source: "fallback", file: "", reason: "test: no module", protected_env: [] });
  } finally {
    cleanup();
  }
});

test("a protected /root entry denies every operation in the tree while other trees stay open", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { DANACO_TOOLS_FILES_PATHS_PROTECTED: "/root", DANACO_TOOLS_CORE_AUDIT_FILE: join(root, "audit.jsonl") });
    for (const operation of ["read", "write", "list", "grep", "stat"])
      for (const path of ["/root", "/root/notes.txt", "/root/sub/new.txt", "/root/.bashrc"]) expect(() => checkPath(operation, path, undefined, "", runtime)).toThrow(PolicyDenied);
    expect(checkPath("read", "/etc/hostname", undefined, "", runtime)).toBe("/etc/hostname");
    expect(checkPath("read", root, undefined, "", runtime)).toBe(root);
  } finally {
    cleanup();
  }
});

test("an installed secrets guard receives both path forms and the working directory, and its failure denies access", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { DANACO_TOOLS_CORE_AUDIT_FILE: join(root, "audit.jsonl") });
    const seen: string[] = [];
    installSecretsGuard(fakeGuard((path) => {
      seen.push(path);
      return path.endsWith("/");
    }));
    expect(isProtected(join(root, "dir"), undefined, runtime)).toBe(true);
    expect(seen).toEqual([join(root, "dir"), join(root, "dir") + "/"]);
    installSecretsGuard(fakeGuard((path) => path === join(root, "plain")));
    expect(isProtected(join(root, "plain"), undefined, runtime)).toBe(true);
    expect(isProtected(join(root, "other"), undefined, runtime)).toBe(false);
    expect(isProtected(join(root, "a", ".ssh", "key"), undefined, runtime)).toBe(false);
    expect(isProtected(join(root, ".gnupg", "x"), undefined, runtime)).toBe(true);
    const directories: string[] = [];
    installSecretsGuard(fakeGuard((_path, cwd) => {
      directories.push(cwd);
      return false;
    }));
    isProtected("file.txt", "/srv/cwd", runtime);
    isProtected("file.txt", undefined, runtime);
    expect(directories[0]).toBe("/srv/cwd");
    expect(directories[2]).toBe(root);
    installSecretsGuard(fakeGuard(() => {
      throw new Error("guard failure");
    }));
    expect(isProtected(join(root, "file.txt"), undefined, runtime)).toBe(true);
    expect(() => checkPath("read", join(root, "file.txt"), undefined, "", runtime)).toThrow(PolicyDenied);
    expect(guardStatus(runtime).source).toBe("secrets_guard");
    expect(guardStatus(runtime).file).toBe("/fake/secrets_guard.py");
  } finally {
    cleanup();
  }
});

test("filterPaths and partitionPaths keep order, count hidden paths and pass the working directory", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = tree(root);
    const paths = [join(root, "ok", "file.txt"), join(root, "private", "data.txt"), join(root, "innocent", "data.txt")];
    expect(filterPaths(paths, undefined, runtime)).toEqual([paths[0] ?? ""]);
    expect(partitionPaths(paths, undefined, runtime)).toEqual([[paths[0] ?? ""], 2]);
    expect(partitionPaths(["x"], join(root, "private"), runtime)).toEqual([[], 1]);
    expect(filterPaths(["x"], join(root, "open"), runtime)).toEqual(["x"]);
  } finally {
    cleanup();
  }
});

test("the audit log records decisions as hashes without content, announces the guard source once and uses private modes", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = tree(root);
    denied(runtime, join(root, "private", "data.txt"));
    checkPath("write", join(root, "ok", "new.txt"), undefined, "danaco_write", runtime);
    checkPath("read", join(root, "ok", "file.txt"), undefined, "", runtime);
    expect(() => checkPath("read", "", undefined, "danaco_read", runtime)).toThrow(PolicyDenied);
    const recorded = events(join(root, "audit.jsonl"));
    const decisions = recorded.filter((event) => event["event"] === "path").map((event) => [event["decision"], event["op"], event["tool"]]);
    expect(decisions).toEqual([["deny", "read", ""], ["allow", "write", "danaco_write"], ["allow", "read", ""], ["deny", "read", "danaco_read"]]);
    const invalid = recorded.filter((event) => event["event"] === "path").at(-1) ?? {};
    const { ts, session, ...rest } = invalid;
    expect(typeof ts).toBe("string");
    expect(session).toBe("test-session");
    expect(rest).toEqual({ event: "path", tool: "danaco_read", op: "read", decision: "deny", reason: "invalid" });
    const allowed = recorded.filter((event) => event["event"] === "path")[1] ?? {};
    expect(String(allowed["path_hash"])).toMatch(/^[0-9a-f]{12}$/);
    const announced = recorded.filter((event) => event["event"] === "guard_source");
    expect(announced).toHaveLength(1);
    expect(announced[0]).toMatchObject({ source: "fallback", file: "", reason: "test: no module" });
    const raw = readFileSync(join(root, "audit.jsonl"), "utf8");
    expect(raw).not.toContain("tajne");
    expect(raw).not.toContain("data.txt");
    expect(statSync(join(root, "audit.jsonl")).mode & 0o777).toBe(0o600);
  } finally {
    cleanup();
  }
});

test("audit writes a timestamp, the session and unescaped text, creates a private directory and never throws", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { DANACO_CODE_CLI_SESSION_ID: "sess-audit" });
    expect(auditFile(runtime)).toBe(join(root, "danaco-tools", "audit.jsonl"));
    expect(auditFile(testRuntime(root, { DANACO_TOOLS_CORE_AUDIT_FILE: "/x/a.jsonl" }))).toBe("/x/a.jsonl");
    audit({ event: "probe", text: "zażółć" }, { ...runtime, sessionId: "sess-audit" });
    const raw = readFileSync(join(root, "danaco-tools", "audit.jsonl"), "utf8");
    expect(raw).toContain("zażółć");
    const record = JSON.parse(raw) as Record<string, unknown>;
    expect(String(record["ts"])).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(record["ts"]).toBe("2023-11-14T22:13:20Z");
    expect([record["session"], record["event"]]).toEqual(["sess-audit", "probe"]);
    expect(statSync(join(root, "danaco-tools")).mode & 0o777).toBe(0o700);
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(() => audit({ event: "probe", value: circular }, runtime)).not.toThrow();
    expect(() => audit({ event: "probe" }, testRuntime(root, { DANACO_TOOLS_CORE_AUDIT_FILE: join(root, "danaco-tools", "audit.jsonl", "x") }))).not.toThrow();
  } finally {
    cleanup();
  }
});

test("exclusionGlobs follow the guard state and cover protected entries inside the root only", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { DANACO_TOOLS_FILES_PATHS_PROTECTED: [join(root, "inside"), join(root, "..", "outside"), root].join(":") });
    installSecretsGuard(fakeGuard());
    expect(exclusionGlobs(root, runtime)).toEqual(["!**/.gnupg/**", "!**/inside/**"]);
    installSecretsGuard(null, "test");
    expect(exclusionGlobs(root, runtime)).toEqual(["!**/.sekrety/**", "!**/.ssh/**", "!**/.gnupg/**", "!**/inside/**"]);
  } finally {
    cleanup();
  }
});
