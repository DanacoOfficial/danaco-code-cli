// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/shell-paths.test.ts
// Responsibility:   Testy ścieżek polecenia powłoki: argumenty jako możliwe ścieżki, wzorce nazw, rozwinięcia powłoki, katalog polecenia z pola żądania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { anchorPath, shellBase, shellOperands } from "@danaco-code-cli/engine/permissions/shell-paths.ts";
import { createCommandAnalyzer, shellLimitsFromConfig } from "@danaco-code-cli/engine/permissions/shell-parser.ts";

const analyzer = createCommandAnalyzer(shellLimitsFromConfig({}));

function operands(command: string, base?: string) {
  return shellOperands(analyzer.analyze(command), base);
}

function paths(command: string, base?: string): string[] {
  return operands(command, base).map((operand) => operand.path);
}

describe("shellOperands", () => {
  test("plain arguments, option values after the equals sign and text glued to a short option are candidates", () => {
    expect(paths("grep -f/etc/shadow --file=/etc/hosts -n needle notes.txt")).toEqual(["/etc/shadow", "/etc/hosts", "needle", "notes.txt"]);
    expect(paths("ls -l --all -la")).toEqual(["a"]);
    expect(paths("cat a.txt | head a.txt")).toEqual(["a.txt"]);
  });

  test("a relative path is anchored in the command directory, an absolute or home path is not", () => {
    expect(paths("cat shadow ./x ../y /etc/hosts ~/notes", "/etc")).toEqual(["/etc/shadow", "/etc/./x", "/etc/../y", "/etc/hosts", "~/notes"]);
    expect(paths("cat shadow", "/")).toEqual(["/shadow"]);
    expect(paths("cat shadow")).toEqual(["shadow"]);
  });

  test("a name pattern is checked through the directory before the pattern", () => {
    expect(operands("cat sub/*.txt /etc/shado[w] *.ts ~/.ss?/id", "/work")).toEqual([
      { raw: "sub/*.txt", path: "/work/sub", hidden: false, pattern: true, pathLike: true },
      { raw: "/etc/shado[w]", path: "/etc", hidden: false, pattern: true, pathLike: true },
      { raw: "*.ts", path: "/work/.", hidden: false, pattern: true, pathLike: false },
      { raw: "~/.ss?/id", path: "~", hidden: false, pattern: true, pathLike: true },
    ]);
  });

  test("an argument with shell expansion or with a parent segment behind a pattern hides its target", () => {
    const hidden = operands("cat $HOME/.ssh/id ${F} `pwd`/x sub/*/../../x {a,b}.txt =ls plain");
    expect(hidden.map((operand) => operand.hidden)).toEqual([true, true, true, true, true, true, false]);
    expect(hidden.slice(0, 6).every((operand) => operand.path === operand.raw)).toBe(true);
    expect(hidden.map((operand) => operand.pathLike)).toEqual([true, false, true, true, false, false, false]);
  });

  test("an analysis without commands has no operands", () => {
    expect(shellOperands({ status: "undetermined", commands: [], constructs: [] }, undefined)).toEqual([]);
  });
});

describe("shellBase and anchorPath", () => {
  test("the command directory is the first non-empty text field from the list", () => {
    expect(shellBase({ command: "ls", cwd: " /work/data " }, ["cwd"])).toBe("/work/data");
    expect(shellBase({ cwd: "", workdir: "/b" }, ["cwd", "workdir"])).toBe("/b");
    expect(shellBase({ cwd: 5 }, ["cwd"])).toBeUndefined();
    expect(shellBase({ cwd: "/a" }, [])).toBeUndefined();
    for (const input of [undefined, null, "text", 7]) expect(shellBase(input, ["cwd"])).toBeUndefined();
    expect(shellBase(Object.create({ cwd: "/inherited" }), ["cwd"])).toBeUndefined();
  });

  test("a relative path is joined to the base with one separator", () => {
    expect(anchorPath("a/b", "/srv")).toBe("/work/a/b");
    expect(anchorPath("a", "/work/")).toBe("/work/a");
    expect(anchorPath("/a", "/srv")).toBe("/a");
    expect(anchorPath("~/a", "/srv")).toBe("~/a");
    expect(anchorPath("a", undefined)).toBe("a");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
