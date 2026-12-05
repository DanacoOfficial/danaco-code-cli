// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/path-resolve.test.ts
// Responsibility:   Moduł path-resolve.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPathResolver, isWithin } from "@danaco-code-cli/engine/permissions/path-resolve.ts";
import type { FileSystemPort, FsError, FsErrorCode, PathResolver } from "@danaco-code-cli/engine/permissions/types.ts";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";

function fsError(path: string, failure: unknown): Result<never, FsError> {
  const errno = (failure as NodeJS.ErrnoException).code ?? "";
  const code: FsErrorCode = errno === "ENOENT" || errno === "ENOTDIR" ? "not-found" : errno === "EACCES" ? "not-permitted" : "io";
  return err({ code, path, message: errno });
}

function unused(path: string): Result<never, FsError> {
  return err({ code: "io", path, message: "not used by the path resolver" });
}

/** Port na prawdziwym dysku: dowiązania rozwiązuje system plików, a nie mock. */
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

function stubFs(overrides: Partial<FileSystemPort>): FileSystemPort {
  return { ...diskFs, ...overrides };
}

let root = "";
let work = "";
let outside = "";
let home = "";
let resolver: PathResolver;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "danaco-permissions-path-")));
  work = join(root, "work");
  outside = join(root, "outside");
  home = join(root, "home");
  mkdirSync(join(work, "src"), { recursive: true });
  mkdirSync(join(outside, "nested"), { recursive: true });
  mkdirSync(home);
  writeFileSync(join(work, "src", "a.ts"), "a");
  writeFileSync(join(outside, "secret.txt"), "secret");
  symlinkSync(join(outside, "nested"), join(work, "link-out"));
  symlinkSync(join(work, "src"), join(work, "link-in"));
  symlinkSync(join(outside, "missing.txt"), join(work, "dangling"));
  symlinkSync(join(work, "loop-b"), join(work, "loop-a"));
  symlinkSync(join(work, "loop-a"), join(work, "loop-b"));
  symlinkSync(work, join(root, "alias"));
  resolver = createPathResolver({ cwd: work, home, fs: diskFs });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("normalize", () => {
  test("expands the home directory only for the bare and slash forms", () => {
    expect(resolver.normalize("~")).toBe(home);
    expect(resolver.normalize("~/notes/a.md")).toBe(join(home, "notes", "a.md"));
    expect(resolver.normalize("~other/a.md")).toBe(join(work, "~other", "a.md"));
  });

  test("resolves a relative path against the working directory or the given base", () => {
    expect(resolver.normalize("src/a.ts")).toBe(join(work, "src", "a.ts"));
    expect(resolver.normalize("a.ts", "/base/dir")).toBe("/base/dir/a.ts");
    expect(resolver.normalize("a.ts", "sub")).toBe(join(work, "sub", "a.ts"));
    expect(resolver.normalize("a.ts", "~/sub")).toBe(join(home, "sub", "a.ts"));
    expect(resolver.normalize("")).toBe(work);
  });

  test("removes dot segments, duplicate separators and a trailing separator without touching the disk", () => {
    expect(resolver.normalize("/a/./b//c/")).toBe("/a/b/c");
    expect(resolver.normalize("/a/b/../c")).toBe("/a/c");
    expect(resolver.normalize("/../../etc/passwd")).toBe("/etc/passwd");
    expect(resolver.normalize("/")).toBe("/");
    expect(resolver.normalize("src/../../outside/secret.txt")).toBe(join(outside, "secret.txt"));
  });

  test("does not follow links", () => {
    expect(resolver.normalize(join(work, "link-out", "x"))).toBe(join(work, "link-out", "x"));
  });

  test("roots the result when the working directory is not absolute", () => {
    const loose = createPathResolver({ cwd: "relative/cwd", home: "", fs: diskFs });
    expect(loose.normalize("a.ts")).toBe("/relative/cwd/a.ts");
    expect(loose.normalize("~/a.ts")).toBe("/a.ts");
  });
});

describe("canonicalize", () => {
  test("returns an existing path without links unchanged", () => {
    expect(resolver.canonicalize(join(work, "src", "a.ts"))).toEqual(ok(join(work, "src", "a.ts")));
    expect(resolver.canonicalize("src/a.ts")).toEqual(ok(join(work, "src", "a.ts")));
    expect(resolver.canonicalize("/")).toEqual(ok("/"));
  });

  test("resolves links in the middle and at the end of a path", () => {
    expect(resolver.canonicalize(join(work, "link-in", "a.ts"))).toEqual(ok(join(work, "src", "a.ts")));
    expect(resolver.canonicalize(join(work, "link-out"))).toEqual(ok(join(outside, "nested")));
    expect(resolver.canonicalize(join(root, "alias", "src"))).toEqual(ok(join(work, "src")));
  });

  test("canonicalizes the longest existing ancestor of a missing path and appends the rest", () => {
    expect(resolver.canonicalize(join(work, "src", "new", "deep", "b.ts"))).toEqual(ok(join(work, "src", "new", "deep", "b.ts")));
    expect(resolver.canonicalize(join(work, "link-out", "new.txt"))).toEqual(ok(join(outside, "nested", "new.txt")));
    expect(resolver.canonicalize(join(work, "src", "a.ts", "below"))).toEqual(ok(join(work, "src", "a.ts", "below")));
  });

  test("expands the home directory and uses the base for a relative path", () => {
    expect(resolver.canonicalize("~")).toEqual(ok(home));
    expect(resolver.canonicalize("~/new.txt")).toEqual(ok(join(home, "new.txt")));
    expect(resolver.canonicalize("a.ts", join(root, "alias", "src"))).toEqual(ok(join(work, "src", "a.ts")));
  });

  test("rejects an empty path, a NUL byte and the home directory of another user", () => {
    const empty = resolver.canonicalize("");
    const zeroByte = resolver.canonicalize("src/a.ts\0.png");
    expect(empty.ok ? "" : empty.error.code).toBe("empty");
    expect(zeroByte.ok ? "" : zeroByte.error.code).toBe("invalid");
    for (const path of ["~root/.ssh/id_rsa", "~+/x", "~-"]) {
      const result = resolver.canonicalize(path);
      expect(result.ok ? "" : result.error.code).toBe("invalid");
    }
  });

  test("rejects an invalid base", () => {
    const emptyBase = resolver.canonicalize("a.ts", "");
    const zeroByteBase = resolver.canonicalize("a.ts", "/base\0");
    expect(emptyBase.ok ? "" : emptyBase.error.code).toBe("empty");
    expect(zeroByteBase.ok ? "" : zeroByteBase.error.code).toBe("invalid");
  });

  test("rejects a path that has no absolute anchor", () => {
    const loose = createPathResolver({ cwd: "relative/cwd", home: "", fs: diskFs });
    const relative = loose.canonicalize("a.ts");
    const homeForm = loose.canonicalize("~/a.ts");
    expect(relative.ok ? "" : relative.error.code).toBe("invalid");
    expect(homeForm.ok ? "" : homeForm.error.code).toBe("invalid");
    expect(loose.canonicalize(join(work, "src"))).toEqual(ok(join(work, "src")));
  });
});

describe("canonicalize against hostile paths", () => {
  test("a link whose target does not exist is an error, not a path inside its directory", () => {
    const direct = resolver.canonicalize(join(work, "dangling"));
    const below = resolver.canonicalize(join(work, "dangling", "child.txt"));
    expect(direct.ok ? "" : direct.error.code).toBe("unresolvable");
    expect(below.ok ? "" : below.error.code).toBe("unresolvable");
  });

  test("a link loop is an error", () => {
    const result = resolver.canonicalize(join(work, "loop-a", "x"));
    expect(result.ok ? "" : result.error.code).toBe("unresolvable");
  });

  test("a parent segment after a link that leaves the tree is ambiguous and rejected", () => {
    const absolute = resolver.canonicalize(join(work, "link-out") + "/../secret.txt");
    const relative = resolver.canonicalize("link-out/../secret.txt");
    expect(absolute.ok ? absolute.value : absolute.error.code).toBe("unresolvable");
    expect(relative.ok ? relative.value : relative.error.code).toBe("unresolvable");
  });

  test("a relative parent segment is rejected when the working directory itself is a link elsewhere", () => {
    const linked = createPathResolver({ cwd: join(work, "link-out"), home, fs: diskFs });
    const result = linked.canonicalize("../secret.txt");
    expect(result.ok ? result.value : result.error.code).toBe("unresolvable");
  });

  test("a parent segment after a link is accepted when both readings agree", () => {
    expect(resolver.canonicalize(join(work, "link-in") + "/../src/a.ts")).toEqual(ok(join(work, "src", "a.ts")));
    const viaAlias = createPathResolver({ cwd: join(root, "alias", "src"), home, fs: diskFs });
    expect(viaAlias.canonicalize("../src/a.ts")).toEqual(ok(join(work, "src", "a.ts")));
  });

  test("parent segments leave the working directory in the canonical result", () => {
    expect(resolver.canonicalize("src/../../outside/secret.txt")).toEqual(ok(join(outside, "secret.txt")));
    expect(resolver.canonicalize("../outside/secret.txt")).toEqual(ok(join(outside, "secret.txt")));
  });

  test("parent segments after a missing directory and above the root are resolved from the spelling", () => {
    expect(resolver.canonicalize(join(work, "missing", "deeper") + "/../../src/a.ts")).toEqual(ok(join(work, "src", "a.ts")));
    expect(resolver.canonicalize(`/../..${work}/src`)).toEqual(ok(join(work, "src")));
  });

  test("a parent segment after a dangling link is an error", () => {
    const result = resolver.canonicalize(join(work, "dangling") + "/../src/a.ts");
    expect(result.ok ? result.value : result.error.code).toBe("unresolvable");
  });
});

describe("canonicalize with a failing port", () => {
  const failure = (code: FsErrorCode) => (path: string) => err({ code, path, message: code });

  test("an input or permission error while resolving links is an error", () => {
    for (const code of ["io", "not-permitted"] as const) {
      const failing = createPathResolver({ cwd: "/work", home: "/home", fs: stubFs({ realPath: failure(code) }) });
      const result = failing.canonicalize("/work/a.ts");
      expect(result.ok ? "" : result.error.code).toBe("unresolvable");
    }
  });

  test("an entry that cannot be inspected is an error", () => {
    const fs = stubFs({ realPath: failure("not-found"), entryKind: failure("not-permitted") });
    const result = createPathResolver({ cwd: "/work", home: "/home", fs }).canonicalize("/work/a.ts");
    expect(result.ok ? "" : result.error.code).toBe("unresolvable");
  });

  test("a resolved path that is not absolute is an error", () => {
    const fs = stubFs({ realPath: () => ok("relative/result") });
    const result = createPathResolver({ cwd: "/work", home: "/home", fs }).canonicalize("/work/a.ts");
    expect(result.ok ? "" : result.error.code).toBe("unresolvable");
  });

  test("a root that cannot be found is an error", () => {
    const fs = stubFs({ realPath: failure("not-found"), entryKind: failure("not-found") });
    const result = createPathResolver({ cwd: "/work", home: "/home", fs }).canonicalize("/work/a.ts");
    expect(result.ok ? "" : result.error.code).toBe("unresolvable");
  });

  test("a failure while resolving a parent segment is an error", () => {
    const fs = stubFs({ realPath: (path) => (path === "/work/a" ? err({ code: "io", path, message: "io" }) : ok(path)) });
    const result = createPathResolver({ cwd: "/work", home: "/home", fs }).canonicalize("/work/a/../b");
    expect(result.ok ? "" : result.error.code).toBe("unresolvable");
  });

  test("a trailing separator in the resolved path is removed", () => {
    const fs = stubFs({ realPath: (path) => ok(`${path}/`) });
    expect(createPathResolver({ cwd: "/work", home: "/home", fs }).canonicalize("/work/a")).toEqual(ok("/work/a"));
  });
});

describe("isWithin", () => {
  test("accepts the directory itself and paths below it", () => {
    expect(isWithin("/work", "/work")).toBe(true);
    expect(isWithin("/work/src/a.ts", "/work")).toBe(true);
    expect(isWithin("/work/src/", "/work/")).toBe(true);
    expect(isWithin("/anything/at/all", "/")).toBe(true);
    expect(isWithin("/", "/")).toBe(true);
  });

  test("compares whole segments, so a sibling with the same prefix is outside", () => {
    expect(isWithin("/workspace/a.ts", "/work")).toBe(false);
    expect(isWithin("/work-evil/a.ts", "/work")).toBe(false);
    expect(isWithin("/work", "/work/src")).toBe(false);
    expect(isWithin("/Work/a.ts", "/work")).toBe(false);
  });

  test("returns false for spellings that are not normalized absolute paths", () => {
    expect(isWithin("/work/../etc/passwd", "/work")).toBe(false);
    expect(isWithin("/work/./a.ts", "/work")).toBe(false);
    expect(isWithin("/work/a.ts", "/work/../work")).toBe(false);
    expect(isWithin("work/a.ts", "/work")).toBe(false);
    expect(isWithin("/work/a.ts", "work")).toBe(false);
    expect(isWithin("", "")).toBe(false);
    expect(isWithin("/work/a\0.ts", "/work")).toBe(false);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
