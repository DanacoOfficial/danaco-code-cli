// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/tool-paths.test.ts
// Responsibility:   Moduł tool-paths.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { readGroup } from "@danaco-code-cli/config/index.ts";
import { PERMISSION } from "@danaco-code-cli/engine/permissions/keys.ts";
import { createPathResolver } from "@danaco-code-cli/engine/permissions/path-resolve.ts";
import { createToolPathResolver } from "@danaco-code-cli/engine/permissions/tool-paths.ts";
import type { FileSystemPort, FsError, PathResolver, ToolPathFacts } from "@danaco-code-cli/engine/permissions/types.ts";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";

/** Mock kanonizacji: ścieżka względna trafia pod /work, a zapis ze słowem „unresolvable” daje błąd. */
const resolver: PathResolver = {
  normalize: (path) => path,
  canonicalize: (path) =>
    path.includes("unresolvable") ? err({ code: "unresolvable", path, message: "mock failure" }) : ok(path.startsWith("/") ? path : `/work/${path}`),
};

const DEFAULT_ENTRIES = readGroup(PERMISSION, {}).TOOL_PATHS;

function resolve(entries: readonly string[], tool: string, input: unknown): ToolPathFacts | undefined {
  return createToolPathResolver(entries, resolver).resolver.resolve({ tool, input });
}

describe("map entries", () => {
  test("the default list of the PERMISSION group has no invalid entry and maps the built-in file tools", () => {
    const map = createToolPathResolver(DEFAULT_ENTRIES, resolver);
    expect(map.invalid).toEqual([]);
    for (const tool of ["Read", "SearchContent", "SearchFile", "Stat", "Write", "Edit", "MultiEdit", "NotebookEdit"]) {
      expect(map.resolver.resolve({ tool, input: {} })).toBeDefined();
    }
  });

  test("white space around the parts of an entry is ignored", () => {
    expect(resolve([" Read = read : file_path | paths "], "Read", { file_path: "/work/a.ts", paths: ["/work/b.ts"] })).toEqual({
      paths: [
        { path: "/work/a.ts", access: "read" },
        { path: "/work/b.ts", access: "read" },
      ],
      unresolved: false,
    });
  });

  test("entries that cannot be read are reported", () => {
    const broken = ["", "Read", "=read:path", "read:path", "Read=", "Read=read", "Read=read:", "Read=exec:path", "Read=:path", "Read=read:a||b", "Read=READ:a"];
    const map = createToolPathResolver([...broken, "Stat=read:paths"], resolver);
    expect(map.invalid).toEqual(broken);
    expect(map.resolver.resolve({ tool: "Stat", input: { paths: ["a"] } })).toEqual({ paths: [{ path: "/work/a", access: "read" }], unresolved: false });
  });

  test("an optional write entry does not make the paths unresolved when its field is absent", () => {
    const entries = ["Bash=read:cwd|stdin_file", "Bash=write?:save_to"];
    expect(resolve(entries, "Bash", { command: "ls" })).toEqual({ paths: [], unresolved: false });
    expect(resolve(entries, "Bash", { command: "ls", cwd: "/data", save_to: "out.txt" })).toEqual({
      paths: [
        { path: "/data", access: "read" },
        { path: "/work/out.txt", access: "write" },
      ],
      unresolved: false,
    });
    expect(resolve(entries, "Bash", { save_to: 5 })).toEqual({ paths: [], unresolved: true });
    expect(resolve(["Write=write:file_path"], "Write", {})).toEqual({ paths: [], unresolved: true });
    expect(createToolPathResolver(["Bash=?:save_to", "Bash=exec?:save_to"], resolver).invalid).toEqual(["Bash=?:save_to", "Bash=exec?:save_to"]);
    expect(resolve(DEFAULT_ENTRIES, "Bash", { command: "ls" })).toEqual({ paths: [], unresolved: false });
  });

  test("an entry without a tool name maps nothing", () => {
    expect(resolve(["=read:path", "read:path", ""], "Read", { path: "/work/a.ts" })).toBeUndefined();
  });

  test("a tool with a broken entry has unresolved paths instead of being unmapped", () => {
    expect(resolve(["Read=reed:file_path"], "Read", { file_path: "/work/a.ts" })).toEqual({ paths: [], unresolved: true });
    expect(resolve(["Write=write:file_path", "Write=oops"], "Write", { file_path: "/work/a.ts" })).toEqual({
      paths: [{ path: "/work/a.ts", access: "write" }],
      unresolved: true,
    });
  });

  test("entries of the same tool are merged, so one tool can read one path and write another", () => {
    const entries = ["Write=write:file_path", "Write=read:content_from"];
    expect(resolve(entries, "Write", { file_path: "/work/out.txt", content_from: "/etc/shadow" })).toEqual({
      paths: [
        { path: "/work/out.txt", access: "write" },
        { path: "/etc/shadow", access: "read" },
      ],
      unresolved: false,
    });
    expect(resolve(entries, "Write", { file_path: "/work/out.txt" })?.unresolved).toBe(false);
    expect(resolve(entries, "Write", { content_from: "/etc/shadow" })).toEqual({ paths: [{ path: "/etc/shadow", access: "read" }], unresolved: true });
  });

  test("every write entry of a tool needs its own path", () => {
    const entries = ["Move=write:source", "Move=write:destination"];
    expect(resolve(entries, "Move", { source: "a", destination: "b" })?.unresolved).toBe(false);
    expect(resolve(entries, "Move", { source: "a" })?.unresolved).toBe(true);
  });
});

describe("resolve", () => {
  test("a tool outside the map gets no result", () => {
    for (const tool of ["Monitor", "read", "Read ", "mcp__files__Read", "__proto__", "constructor", "toString", ""]) {
      expect(resolve(DEFAULT_ENTRIES, tool, { file_path: "/etc/passwd", path: "/etc/passwd" })).toBeUndefined();
    }
  });

  test("a string field gives one path and a list field gives many", () => {
    expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: "src/a.ts", paths: ["/work/b.ts", "c.ts"] })).toEqual({
      paths: [
        { path: "/work/src/a.ts", access: "read" },
        { path: "/work/b.ts", access: "read" },
        { path: "/work/c.ts", access: "read" },
      ],
      unresolved: false,
    });
    expect(resolve(DEFAULT_ENTRIES, "Edit", { file_path: "/work/a.ts", old_string: "/etc/passwd" })).toEqual({
      paths: [{ path: "/work/a.ts", access: "write" }],
      unresolved: false,
    });
  });

  test("alternative field names of one entry are all read", () => {
    expect(resolve(DEFAULT_ENTRIES, "Write", { path: "/work/a.ts" })?.paths).toEqual([{ path: "/work/a.ts", access: "write" }]);
    expect(resolve(DEFAULT_ENTRIES, "Write", { file_path: "/work/a.ts", path: "/etc/passwd" })?.paths).toEqual([
      { path: "/work/a.ts", access: "write" },
      { path: "/etc/passwd", access: "write" },
    ]);
  });

  test("a read without a path is resolved, a write without a path is not", () => {
    expect(resolve(DEFAULT_ENTRIES, "SearchContent", { pattern: "x" })).toEqual({ paths: [], unresolved: false });
    expect(resolve(DEFAULT_ENTRIES, "Write", { content: "x" })).toEqual({ paths: [], unresolved: true });
    expect(resolve(DEFAULT_ENTRIES, "Write", { target: "/etc/passwd" })).toEqual({ paths: [], unresolved: true });
  });

  test("missing input counts as an empty record", () => {
    for (const input of [undefined, null, {}]) {
      expect(resolve(DEFAULT_ENTRIES, "Read", input)).toEqual({ paths: [], unresolved: false });
      expect(resolve(DEFAULT_ENTRIES, "Edit", input)).toEqual({ paths: [], unresolved: true });
    }
  });

  test("an absent, null or blank value counts as no path", () => {
    expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: null, paths: undefined })).toEqual({ paths: [], unresolved: false });
    expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: "   ", paths: ["", " \n"] })).toEqual({ paths: [], unresolved: false });
    expect(resolve(DEFAULT_ENTRIES, "Write", { file_path: " \t " })).toEqual({ paths: [], unresolved: true });
  });

  test("the same path given twice is listed once", () => {
    expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: "/work/a.ts", paths: ["/work/a.ts", " /work/a.ts "] })?.paths).toEqual([
      { path: "/work/a.ts", access: "read" },
    ]);
  });
});

describe("hostile input", () => {
  test("white space around a path is removed before resolution, as the file tools do", () => {
    expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: "  /etc/passwd\n" })?.paths).toEqual([{ path: "/etc/passwd", access: "read" }]);
    expect(resolve(DEFAULT_ENTRIES, "Stat", { paths: ["\t/etc/shadow "] })?.paths).toEqual([{ path: "/etc/shadow", access: "read" }]);
  });

  test("a value that is not a string or a list of strings leaves the paths unresolved", () => {
    for (const value of [7, true, { toString: () => "/work/a.ts" }, [["/work/a.ts"]], ["/work/a.ts", 7], [null]]) {
      expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: value })?.unresolved).toBe(true);
    }
    expect(resolve(DEFAULT_ENTRIES, "Read", { paths: ["/work/a.ts", 7, "/etc/passwd"] })).toEqual({
      paths: [
        { path: "/work/a.ts", access: "read" },
        { path: "/etc/passwd", access: "read" },
      ],
      unresolved: true,
    });
  });

  test("input that is not an object leaves the paths unresolved, also for a read", () => {
    for (const input of ["/etc/passwd", 7, true, ["/etc/passwd"]]) {
      expect(resolve(DEFAULT_ENTRIES, "Read", input)).toEqual({ paths: [], unresolved: true });
    }
  });

  test("inherited fields are not read", () => {
    const inherited: unknown = Object.create({ file_path: "/work/a.ts" });
    expect(resolve(DEFAULT_ENTRIES, "Write", inherited)).toEqual({ paths: [], unresolved: true });
    expect(resolve(["Odd=read:constructor|toString|__proto__"], "Odd", {})).toEqual({ paths: [], unresolved: false });
  });

  test("a path that cannot be canonicalized is kept as written and marks the result unresolved", () => {
    expect(resolve(DEFAULT_ENTRIES, "Read", { file_path: " unresolvable/../x ", paths: ["/work/a.ts"] })).toEqual({
      paths: [
        { path: "unresolvable/../x", access: "read" },
        { path: "/work/a.ts", access: "read" },
      ],
      unresolved: true,
    });
  });
});

describe("with the path resolver of the sector", () => {
  const unused = (path: string): Result<never, FsError> => err({ code: "io", path, message: "not used" });
  const flatFs: FileSystemPort = { readText: unused, writeText: unused, listDirectory: unused, realPath: (path) => ok(path), entryKind: unused };
  const real = createToolPathResolver(DEFAULT_ENTRIES, createPathResolver({ cwd: "/work", home: "/home/user", fs: flatFs })).resolver;

  test("relative, home and parent spellings resolve to absolute paths", () => {
    expect(real.resolve({ tool: "Read", input: { file_path: " src/../../etc/passwd", paths: ["~/.ssh/id_rsa", "src/a.ts"] } })).toEqual({
      paths: [
        { path: "/etc/passwd", access: "read" },
        { path: "/users/user/.ssh/id_rsa", access: "read" },
        { path: "/work/src/a.ts", access: "read" },
      ],
      unresolved: false,
    });
  });

  test("a NUL byte and the home directory of another user stay unresolved", () => {
    expect(real.resolve({ tool: "Write", input: { file_path: "a.ts\0.png" } })).toEqual({ paths: [{ path: "a.ts\0.png", access: "write" }], unresolved: true });
    expect(real.resolve({ tool: "Read", input: { file_path: "~root/.bashrc" } })).toEqual({ paths: [{ path: "~root/.bashrc", access: "read" }], unresolved: true });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
