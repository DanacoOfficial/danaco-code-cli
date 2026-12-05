// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/directory-scope.test.ts
// Responsibility:   Moduł directory-scope.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDirectoryScope, createDirectorySet, toPathScopeCheck } from "@danaco-code-cli/engine/permissions/directory-scope.ts";
import { createPathResolver } from "@danaco-code-cli/engine/permissions/path-resolve.ts";
import type {
  DirectoryScope,
  DirectorySet,
  FileSystemPort,
  FsError,
  FsErrorCode,
  PathResolver,
  ScopePolicy,
  WorkingDirectory,
} from "@danaco-code-cli/engine/permissions/types.ts";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";

function fsError(path: string, failure: unknown): Result<never, FsError> {
  const errno = (failure as NodeJS.ErrnoException).code ?? "";
  const code: FsErrorCode = errno === "ENOENT" || errno === "ENOTDIR" ? "not-found" : errno === "EACCES" ? "not-permitted" : "io";
  return err({ code, path, message: errno });
}

function unused(path: string): Result<never, FsError> {
  return err({ code: "io", path, message: "not used by the directory scope" });
}

/** Port na prawdziwym dysku: ucieczki przez dowiązania sprawdza system plików, a nie mock. */
const diskFs: FileSystemPort = {
  readText: unused,
  writeText: unused,
  listDirectory: unused,
  realPath: (path) => {
    try {
      return ok(realpathSync(path));
    } catch (failure) {
      return fsError(path, failure);
    }
  },
  entryKind: (path) => {
    try {
      const stats = lstatSync(path);
      return ok(stats.isDirectory() ? "directory" : stats.isFile() ? "file" : "other");
    } catch (failure) {
      return fsError(path, failure);
    }
  },
};

const OUTSIDE = "path is outside the working directories";

let root = "";
let work = "";
let outside = "";
let extra = "";
let exempt = "";
let home = "";
let resolver: PathResolver;

function policy(overrides: Partial<ScopePolicy> = {}): ScopePolicy {
  return { blockReads: false, blockWrites: false, exemptReadPaths: [], asGivenDirectories: [], ...overrides };
}

function build(overrides: Partial<ScopePolicy> = {}, cwd: string = work): { directories: DirectorySet; scope: DirectoryScope } {
  const directories = createDirectorySet({ cwd, resolver, fs: diskFs, asGiven: [] });
  return { directories, scope: createDirectoryScope({ directories, policy: policy(overrides), resolver }) };
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "danaco-permissions-scope-")));
  work = join(root, "work");
  outside = join(root, "outside");
  extra = join(root, "extra");
  exempt = join(root, "exempt");
  home = join(root, "home");
  mkdirSync(join(work, "src"), { recursive: true });
  mkdirSync(join(outside, "nested"), { recursive: true });
  mkdirSync(join(root, "work-evil"));
  mkdirSync(join(root, "exempt-evil"));
  mkdirSync(extra);
  mkdirSync(exempt);
  mkdirSync(home);
  writeFileSync(join(work, "src", "a.ts"), "a");
  writeFileSync(join(work, "src", "a$b.ts"), "literal");
  writeFileSync(join(outside, "secret.txt"), "secret");
  writeFileSync(join(outside, "nested", "deep.txt"), "deep");
  writeFileSync(join(root, "work-evil", "x.txt"), "x");
  writeFileSync(join(root, "exempt-evil", "x.txt"), "x");
  writeFileSync(join(extra, "e.txt"), "e");
  writeFileSync(join(exempt, "data.txt"), "data");
  writeFileSync(join(root, "file.txt"), "file");
  symlinkSync(join(outside, "nested"), join(work, "link-out"));
  symlinkSync(join(outside, "secret.txt"), join(work, "link-file"));
  symlinkSync(join(work, "link-out"), join(work, "chain"));
  symlinkSync("..", join(work, "up"));
  symlinkSync(join(outside, "missing.txt"), join(work, "dangling"));
  symlinkSync(exempt, join(work, "link-exempt"));
  symlinkSync(join(outside, "secret.txt"), join(exempt, "link-away"));
  symlinkSync(join(exempt, "data.txt"), join(outside, "to-exempt"));
  symlinkSync(extra, join(root, "extra-link"));
  symlinkSync(work, join(root, "alias"));
  resolver = createPathResolver({ cwd: work, home, fs: diskFs });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("directory set", () => {
  test("the session directory is the first entry, canonical and marked with the cwd source", () => {
    const directories = createDirectorySet({ cwd: join(root, "alias"), resolver, fs: diskFs, asGiven: [] });
    expect(directories.list()).toEqual([{ path: work, given: join(root, "alias"), source: "cwd", asGiven: false }]);
  });

  test("the list is a copy and its entries cannot be changed", () => {
    const { directories } = build();
    const listed = directories.list() as WorkingDirectory[];
    listed.push({ path: "/", given: "/", source: "session", asGiven: false });
    expect(directories.list()).toHaveLength(1);
    const first = listed[0];
    expect(() => {
      if (first !== undefined) first.path = "/";
    }).toThrow();
    expect(directories.list()[0]?.path).toBe(work);
  });

  test("add stores the canonical path together with the given spelling and the source", () => {
    const { directories } = build();
    expect(directories.add(join(root, "extra-link"), "flag")).toEqual(ok({ path: extra, given: join(root, "extra-link"), source: "flag", asGiven: false }));
    expect(directories.add("~", "user")).toEqual(ok({ path: home, given: "~", source: "user", asGiven: false }));
    expect(directories.add("../outside/nested", "cliArg")).toEqual(
      ok({ path: join(outside, "nested"), given: "../outside/nested", source: "cliArg", asGiven: false }),
    );
    expect(directories.list().map((entry) => entry.source)).toEqual(["cwd", "flag", "user", "cliArg"]);
  });

  test("adding the same directory again returns the existing entry", () => {
    const { directories } = build();
    const first = directories.add(extra, "user");
    const second = directories.add(join(root, "extra-link"), "session");
    expect(second).toEqual(first);
    expect(directories.add(work, "session")).toEqual(ok({ path: work, given: work, source: "cwd", asGiven: false }));
    expect(directories.list()).toHaveLength(2);
  });

  test("add rejects a missing path, a file and a path that cannot be resolved", () => {
    const { directories } = build();
    const codes = [join(root, "nope"), join(root, "file.txt"), "", "extra\0", "~root", join(work, "dangling")].map((path) => {
      const result = directories.add(path, "session");
      return result.ok ? "ok" : result.error.code;
    });
    expect(codes).toEqual(["not-found", "not-directory", "invalid", "invalid", "invalid", "invalid"]);
    expect(directories.list()).toHaveLength(1);
  });

  test("add rejects a directory that the port cannot inspect", () => {
    const failing: FileSystemPort = { ...diskFs, entryKind: (path) => err({ code: "not-permitted", path, message: "denied" }) };
    const directories = createDirectorySet({ cwd: work, resolver, fs: failing, asGiven: [] });
    const result = directories.add(extra, "session");
    expect(result.ok ? "ok" : result.error.code).toBe("invalid");
    expect(directories.list()).toEqual([]);
  });

  test("a session directory that does not exist leaves the set empty, so nothing is inside", () => {
    const missing = join(root, "nope");
    const { directories, scope } = build({}, missing);
    expect(directories.list()).toEqual([]);
    expect(scope.check(join(missing, "a.txt"), "read").outcome).toBe("ask");
    expect(scope.check(join(work, "src", "a.ts"), "read").outcome).toBe("ask");
  });

  test("remove deletes the entry of the given path and source, by any of its spellings", () => {
    const { directories } = build();
    directories.add(join(root, "extra-link"), "session");
    directories.add(join(outside, "nested"), "session");
    directories.add(home, "session");
    expect(directories.remove(join(root, "extra-link"), "session")).toEqual(ok(true));
    expect(directories.remove(join(work, "link-out"), "session")).toEqual(ok(true));
    expect(directories.remove(join(root, "home", "..", "home"), "session")).toEqual(ok(true));
    expect(directories.list().map((entry) => entry.path)).toEqual([work]);
  });

  test("remove reports false for another source, an unknown path and a path that cannot be resolved", () => {
    const { directories } = build();
    directories.add(extra, "user");
    directories.add(home, "session");
    expect(directories.remove(extra, "session")).toEqual(ok(false));
    expect(directories.remove(join(outside, "nested"), "session")).toEqual(ok(false));
    expect(directories.remove("~root", "session")).toEqual(ok(false));
    expect(directories.list()).toHaveLength(3);
  });

  test("remove refuses the session directory, managed entries and an empty path", () => {
    const { directories } = build();
    directories.add(extra, "managed");
    const codes = [directories.remove(work, "cwd"), directories.remove(extra, "managed"), directories.remove("", "session")].map((result) =>
      result.ok ? "ok" : result.error.code,
    );
    expect(codes).toEqual(["read-only", "read-only", "invalid"]);
    expect(directories.list().map((entry) => entry.path)).toEqual([work, extra]);
  });
});

describe("directories taken as given", () => {
  test("a listed directory keeps its spelling and is marked", () => {
    const directories = createDirectorySet({ cwd: work, resolver, fs: diskFs, asGiven: [work, extra] });
    expect(directories.list()).toEqual([{ path: work, given: work, source: "cwd", asGiven: true }]);
    expect(directories.add(`${extra}/`, "flag")).toEqual(ok({ path: extra, given: `${extra}/`, source: "flag", asGiven: true }));
  });

  test("a listed spelling that is not normalized still matches the same raw spelling", () => {
    const raw = `${extra}/`;
    const directories = createDirectorySet({ cwd: work, resolver, fs: diskFs, asGiven: [raw] });
    expect(directories.add(raw, "flag")).toEqual(ok({ path: extra, given: raw, source: "flag", asGiven: true }));
  });

  test("a listed directory that is itself a link is refused", () => {
    const link = join(root, "extra-link");
    const directories = createDirectorySet({ cwd: work, resolver, fs: diskFs, asGiven: [link, join(root, "alias")] });
    const result = directories.add(link, "flag");
    expect(result.ok ? "ok" : result.error.code).toBe("not-directory");
    const linkedSession = createDirectorySet({ cwd: join(root, "alias"), resolver, fs: diskFs, asGiven: [join(root, "alias")] });
    expect(linkedSession.list()).toEqual([]);
  });

  test("files of a listed directory that runs through a link count as outside", () => {
    const through = join(root, "alias", "src");
    const given = createDirectorySet({ cwd: home, resolver, fs: diskFs, asGiven: [through] });
    expect(given.add(through, "flag")).toEqual(ok({ path: through, given: through, source: "flag", asGiven: true }));
    const strict = createDirectoryScope({ directories: given, policy: policy(), resolver });
    expect(strict.check(join(through, "a.ts"), "read").outcome).toBe("ask");

    const resolved = createDirectorySet({ cwd: home, resolver, fs: diskFs, asGiven: [] });
    resolved.add(through, "flag");
    const lenient = createDirectoryScope({ directories: resolved, policy: policy(), resolver });
    expect(lenient.check(join(through, "a.ts"), "read").outcome).toBe("inside");
  });

  test("a directory replaced by a link after it was added gives no access to the link target", () => {
    for (const asGiven of [true, false]) {
      const swap = join(root, `swap-${asGiven}`);
      mkdirSync(swap);
      const directories = createDirectorySet({ cwd: home, resolver, fs: diskFs, asGiven: asGiven ? [swap] : [] });
      directories.add(swap, "flag");
      const scope = createDirectoryScope({ directories, policy: policy({ blockReads: true }), resolver });
      expect(scope.check(join(swap, "secret.txt"), "read").outcome).toBe("inside");
      rmSync(swap, { recursive: true });
      symlinkSync(outside, swap);
      const verdict = scope.check(join(swap, "secret.txt"), "read");
      expect(verdict.outcome).toBe("deny");
      expect(verdict.path).toBe(join(outside, "secret.txt"));
    }
  });
});

describe("scope inside the working directories", () => {
  test("a path equal to a working directory or below it is inside for both kinds of access", () => {
    const { scope } = build();
    expect(scope.check(join(work, "src", "a.ts"), "read")).toEqual({ outcome: "inside", firm: false, path: join(work, "src", "a.ts"), access: "read" });
    expect(scope.check("src/a.ts", "write")).toEqual({ outcome: "inside", firm: false, path: join(work, "src", "a.ts"), access: "write" });
    expect(scope.check(work, "read").outcome).toBe("inside");
    expect(scope.check(join(work, "new", "file.txt"), "write", "shell").outcome).toBe("inside");
    expect(scope.check(join(root, "alias", "src", "a.ts"), "read").path).toBe(join(work, "src", "a.ts"));
  });

  test("blocks do not touch paths inside the working directories", () => {
    const { scope } = build({ blockReads: true, blockWrites: true });
    expect(scope.check("src/a.ts", "read").outcome).toBe("inside");
    expect(scope.check("src/new.ts", "write").outcome).toBe("inside");
  });

  test("an added directory widens the scope and its removal narrows it again", () => {
    const { directories, scope } = build({ blockWrites: true });
    expect(scope.check(join(extra, "e.txt"), "write").outcome).toBe("deny");
    directories.add(extra, "session");
    expect(scope.check(join(extra, "e.txt"), "write").outcome).toBe("inside");
    directories.remove(extra, "session");
    expect(scope.check(join(extra, "e.txt"), "write").outcome).toBe("deny");
  });
});

describe("scope outside the working directories", () => {
  test("without a block every access outside asks softly", () => {
    const { scope } = build();
    const target = join(outside, "secret.txt");
    for (const access of ["read", "write"] as const) {
      for (const origin of ["tool", "shell"] as const) {
        expect(scope.check(target, access, origin)).toEqual({ outcome: "ask", firm: false, path: target, access, reason: OUTSIDE });
      }
    }
  });

  test("the read block denies file tools and asks firmly for shell commands", () => {
    const { scope } = build({ blockReads: true });
    const target = join(outside, "secret.txt");
    const tool = scope.check(target, "read");
    const shell = scope.check(target, "read", "shell");
    expect([tool.outcome, tool.firm, shell.outcome, shell.firm]).toEqual(["deny", true, "ask", true]);
    expect(tool.reason).toContain("blockReadsOutsideWorkingDirectories");
    expect(scope.check(target, "write")).toEqual({ outcome: "ask", firm: false, path: target, access: "write", reason: OUTSIDE });
    expect(scope.check(target, "write", "shell").firm).toBe(false);
  });

  test("the write block denies file tools and leaves shell commands with a soft question", () => {
    const { scope } = build({ blockWrites: true });
    const target = join(outside, "new.txt");
    const tool = scope.check(target, "write");
    expect([tool.outcome, tool.firm]).toEqual(["deny", true]);
    expect(tool.reason).toContain("blockWritesOutsideWorkingDirectories");
    expect(scope.check(target, "write", "shell")).toEqual({ outcome: "ask", firm: false, path: target, access: "write", reason: OUTSIDE });
    expect(scope.check(target, "read")).toEqual({ outcome: "ask", firm: false, path: target, access: "read", reason: OUTSIDE });
  });

  test("the policy is read at every check", () => {
    const live = policy();
    const directories = createDirectorySet({ cwd: work, resolver, fs: diskFs, asGiven: [] });
    const scope = createDirectoryScope({ directories, policy: live, resolver });
    expect(scope.check(join(outside, "secret.txt"), "read").outcome).toBe("ask");
    live.blockReads = true;
    expect(scope.check(join(outside, "secret.txt"), "read").outcome).toBe("deny");
  });
});

describe("read exemptions", () => {
  test("an exempt path outside the working directories asks softly and allows nothing", () => {
    const { scope } = build({ blockReads: true, blockWrites: true, exemptReadPaths: [exempt] });
    const target = join(exempt, "data.txt");
    for (const origin of ["tool", "shell"] as const) {
      const verdict = scope.check(target, "read", origin);
      expect([verdict.outcome, verdict.firm, verdict.path]).toEqual(["ask", false, target]);
      expect(verdict.reason).toContain("blockReadsExemptPaths");
    }
    expect(scope.check(exempt, "read").outcome).toBe("ask");
    expect(scope.check(target, "write").outcome).toBe("deny");
  });

  test("an exemption has no effect without the read block", () => {
    const { scope } = build({ exemptReadPaths: [exempt] });
    expect(scope.check(join(exempt, "data.txt"), "read").reason).toBe(OUTSIDE);
  });

  test("a link inside an exempt directory does not exempt its target", () => {
    const { scope } = build({ blockReads: true, exemptReadPaths: [exempt] });
    const verdict = scope.check(join(exempt, "link-away"), "read");
    expect([verdict.outcome, verdict.firm, verdict.path]).toEqual(["deny", true, join(outside, "secret.txt")]);
  });

  test("a link from outside to an exempt file is not exempt by its own spelling", () => {
    const { scope } = build({ blockReads: true, exemptReadPaths: [exempt] });
    expect(scope.check(join(outside, "to-exempt"), "read").outcome).toBe("deny");
  });

  test("a sibling that shares the prefix of an exempt directory is not exempt", () => {
    const { scope } = build({ blockReads: true, exemptReadPaths: [exempt] });
    expect(scope.check(join(root, "exempt-evil", "x.txt"), "read").outcome).toBe("deny");
  });

  test("an exempt entry is not resolved, so a link entry needs both spellings listed", () => {
    const link = join(root, "extra-link");
    const single = build({ blockReads: true, exemptReadPaths: [link] }).scope;
    expect(single.check(join(link, "e.txt"), "read").outcome).toBe("deny");
    const both = build({ blockReads: true, exemptReadPaths: [link, extra] }).scope;
    expect(both.check(join(link, "e.txt"), "read")).toMatchObject({ outcome: "ask", firm: false, path: join(extra, "e.txt") });
  });

  test("a spelling through a working directory counts as covered", () => {
    const direct = build({ blockReads: true, exemptReadPaths: [exempt] }).scope;
    expect(direct.check(join(work, "link-exempt", "data.txt"), "read")).toMatchObject({ outcome: "ask", firm: false });
    const viaAlias = build({ blockReads: true, exemptReadPaths: [exempt] }, join(root, "alias")).scope;
    expect(viaAlias.check(join(root, "alias", "link-exempt", "data.txt"), "read")).toMatchObject({ outcome: "ask", firm: false });
  });

  test("entries that are not normalized absolute paths, or are the root, are ignored", () => {
    const entries = ["/", "outside", `${root}/exempt/../outside`, ` ${outside}`, `${outside} `, "~/x", `${outside}/./nested`];
    const { scope } = build({ blockReads: true, exemptReadPaths: entries });
    expect(scope.check(join(outside, "secret.txt"), "read").outcome).toBe("deny");
    expect(scope.check(join(outside, "nested", "deep.txt"), "read").outcome).toBe("deny");
  });
});

describe("escape attempts", () => {
  test("a link inside the working directory that points outside is never inside", () => {
    const open = build().scope;
    const blocked = build({ blockReads: true, blockWrites: true }).scope;
    const paths = [join(work, "link-out", "deep.txt"), join(work, "link-file"), "link-out/new.txt", "chain/deep.txt", "up/outside/secret.txt"];
    for (const path of paths) {
      expect(open.check(path, "read").outcome).toBe("ask");
      expect(open.check(path, "write").outcome).toBe("ask");
      expect(blocked.check(path, "read").outcome).toBe("deny");
      expect(blocked.check(path, "write").outcome).toBe("deny");
    }
    expect(open.check(join(work, "link-file"), "read").path).toBe(join(outside, "secret.txt"));
  });

  test("parent segments that leave the working directory are never inside", () => {
    const open = build().scope;
    const blocked = build({ blockReads: true }).scope;
    const aboveRoot = `${work}/src/${"../".repeat(40)}${outside.slice(1)}/secret.txt`;
    for (const path of ["src/../../outside/secret.txt", "../outside/secret.txt", aboveRoot]) {
      expect(open.check(path, "read")).toMatchObject({ outcome: "ask", path: join(outside, "secret.txt") });
      expect(blocked.check(path, "read").outcome).toBe("deny");
    }
  });

  test("a sibling directory that shares the prefix of the working directory is outside", () => {
    const { scope } = build({ blockWrites: true });
    expect(scope.check(join(root, "work-evil", "x.txt"), "write").outcome).toBe("deny");
    expect(scope.check(`${work}-evil/x.txt`, "read").outcome).toBe("ask");
  });

  test("a parent segment after a link gives a firm result instead of the spelling inside", () => {
    const path = `${work}/link-out/../secret.txt`;
    const open = build().scope.check(path, "read");
    expect([open.outcome, open.firm, open.path]).toEqual(["ask", true, path]);
    expect(open.reason).toContain("path cannot be resolved");
    expect(build({ blockReads: true }).scope.check(path, "read").outcome).toBe("deny");
    expect(build({ blockReads: true }).scope.check(path, "read", "shell")).toMatchObject({ outcome: "ask", firm: true });
    expect(build({ blockReads: true }).scope.check(path, "write")).toMatchObject({ outcome: "ask", firm: true });
  });

  test("a write through a link without a target is firm, because it would land outside", () => {
    const path = join(work, "dangling");
    expect(build().scope.check(path, "write")).toMatchObject({ outcome: "ask", firm: true });
    expect(build({ blockWrites: true }).scope.check(path, "write")).toMatchObject({ outcome: "deny", firm: true });
    expect(build({ blockWrites: true }).scope.check(path, "write", "shell")).toMatchObject({ outcome: "ask", firm: true });
  });

  test("an empty path, a NUL byte and the home directory of another user are firm", () => {
    const open = build().scope;
    const blocked = build({ blockReads: true }).scope;
    for (const path of ["", "src/a.ts\0", "~root/.ssh/id_rsa"]) {
      expect(open.check(path, "read")).toMatchObject({ outcome: "ask", firm: true, path });
      expect(blocked.check(path, "read")).toMatchObject({ outcome: "deny", firm: true });
    }
  });

  test("shell expansion syntax in a shell path is firm and never inside", () => {
    const open = build().scope;
    const blocked = build({ blockReads: true, blockWrites: true }).scope;
    for (const path of ["$HOME/../etc/passwd", "${PWD}/src/a.ts", "`pwd`/src/a.ts", "src/*.ts", "src/?.ts", "src/[ab].ts", "src/{a,b}.ts", "=ls"]) {
      const verdict = open.check(path, "read", "shell");
      expect([verdict.outcome, verdict.firm, verdict.path]).toEqual(["ask", true, path]);
      expect(verdict.reason).toContain("shell expansion");
      expect(blocked.check(path, "read", "shell")).toMatchObject({ outcome: "ask", firm: true });
      expect(blocked.check(path, "write", "shell")).toMatchObject({ outcome: "ask", firm: true });
    }
  });

  test("the same characters in a file tool path are literal", () => {
    const { scope } = build();
    expect(scope.check("src/a$b.ts", "read")).toMatchObject({ outcome: "inside", path: join(work, "src", "a$b.ts") });
    expect(scope.check("src/a$b.ts", "read", "shell").outcome).toBe("ask");
  });
});

describe("toPathScopeCheck", () => {
  test("returns the outcome for the bound origin", () => {
    const { scope } = build({ blockWrites: true });
    const tool = toPathScopeCheck(scope, "tool");
    const shell = toPathScopeCheck(scope, "shell");
    expect(tool("src/a.ts", "write")).toBe("inside");
    expect(tool(join(outside, "new.txt"), "write")).toBe("deny");
    expect(shell(join(outside, "new.txt"), "write")).toBe("ask");
    expect(shell("src/*.ts", "read")).toBe("ask");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
