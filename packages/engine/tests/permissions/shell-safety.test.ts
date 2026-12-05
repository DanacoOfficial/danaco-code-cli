// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/shell-safety.test.ts
// Responsibility:   Testy oceny bezpieczeństwa rozebranego polecenia: lista poleceń, opcje, ścieżki argumentów i cele przekierowań. Rozbiór podają tu obiekty zbudowane w teście, bez parsera.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { DEFAULT_BLOCKED_OPTIONS, assessCommand, lexicalScope } from "@danaco-code-cli/engine/permissions/shell-safety.ts";
import type { SafetyFinding, SafetyProfile } from "@danaco-code-cli/engine/permissions/shell-safety.ts";
import type {
  CommandAnalysis,
  PathAccess,
  PathScopeCheck,
  ShellConstruct,
  ShellRedirect,
  SimpleCommand,
} from "@danaco-code-cli/engine/permissions/types.ts";

/** Gwiazdka wstawiana do wzorców, aby zapis ukośnika z gwiazdką nie wyglądał w pliku jak komentarz. */
const STAR = "*";

function simple(name: string, args: string[] = [], extra: Partial<SimpleCommand> = {}): SimpleCommand {
  return {
    text: [name, ...args].join(" "),
    name,
    args,
    assignments: [],
    redirects: [],
    literal: true,
    nested: false,
    ...extra,
  };
}

function parsed(commands: SimpleCommand[], constructs: ShellConstruct[] = []): CommandAnalysis {
  return { status: "parsed", commands, constructs };
}

function profile(overrides: Partial<SafetyProfile> = {}): SafetyProfile {
  return {
    safeCommands: new Set(["cat", "ls", "echo", "grep", "rg", "wc", "test", "touch"]),
    writeCommands: new Set(["touch"]),
    safeRedirectTargets: new Set(["/dev/null"]),
    blockedOptions: new Set(DEFAULT_BLOCKED_OPTIONS),
    scope: lexicalScope,
    readOnly: false,
    ...overrides,
  };
}

function assess(commands: SimpleCommand[], overrides: Partial<SafetyProfile> = {}): SafetyFinding {
  return assessCommand(parsed(commands), profile(overrides));
}

function isSafe(name: string, args: string[], overrides: Partial<SafetyProfile> = {}): boolean {
  return assess([simple(name, args)], overrides).safe;
}

function redirected(redirect: ShellRedirect, overrides: Partial<SafetyProfile> = {}): boolean {
  return assess([simple("echo", [], { redirects: [redirect] })], overrides).safe;
}

function fileRedirect(target: string, access: PathAccess, literal = true): ShellRedirect {
  return { operator: access === "read" ? "<" : ">", kind: "file", target, literal, access };
}

/** Mock kontroli zakresu: zapisuje wywołania i zwraca ustalony wynik. */
function recordingScope(outcome: ReturnType<PathScopeCheck>): { scope: PathScopeCheck; calls: [string, PathAccess][] } {
  const calls: [string, PathAccess][] = [];
  return {
    calls,
    scope: (path, access) => {
      calls.push([path, access]);
      return outcome;
    },
  };
}

test("the lexical scope treats absolute, home and parent paths as outside", () => {
  for (const path of ["a.txt", "src/a.ts", "./a", "a..b", "...", "", "dir/.hidden", "^/usr"])
    expect(lexicalScope(path, "read")).toBe("inside");
  for (const path of ["/etc/passwd", "/", "~", "~/x", "~root/x", "..", "../x", "a/../../x", "a/.."])
    expect(lexicalScope(path, "write")).toBe("ask");
});

test("commands from the safe list with arguments inside the scope are safe", () => {
  expect(assess([simple("ls", ["-la"]), simple("cat", ["file.txt"])])).toEqual({ safe: true });
  expect(assess([simple("ls", [], { nested: true })]).safe).toBe(true);
});

test("an undetermined analysis is never safe, even with safe commands in it", () => {
  const undetermined: CommandAnalysis = { status: "undetermined", commands: [simple("ls")], constructs: [], reason: "x" };
  expect(assessCommand(undetermined, profile())).toEqual({ safe: false, reason: "x" });
  const silent: CommandAnalysis = { status: "undetermined", commands: [simple("ls")], constructs: [] };
  expect(assessCommand(silent, profile())).toEqual({ safe: false, reason: "analysis is undetermined" });
});

test("an empty analysis is not safe", () => {
  expect(assess([])).toEqual({ safe: false, reason: "empty command" });
});

test("a command or process substitution disables the automatic acceptance", () => {
  for (const construct of ["commandSubstitution", "processSubstitution"] as const) {
    const finding = assessCommand(parsed([simple("ls"), simple("cat")], [construct]), profile());
    expect(finding).toEqual({ safe: false, reason: "command or process substitution" });
  }
  expect(assessCommand(parsed([simple("ls")], ["pipeline", "list", "background", "glob"]), profile()).safe).toBe(true);
});

test("only an exact constant name from the safe list is accepted", () => {
  for (const name of ["rm", "/bin/ls", "./ls", "LS", "ls ", "sudo", "env", "sh"]) expect(isSafe(name, [])).toBe(false);
  expect(assess([simple("", ["x"])]).safe).toBe(false);
  expect(assess([simple("ls", ["$X"], { literal: false })]).safe).toBe(false);
  const finding = assess([simple("ls"), simple("rm", ["-rf", "/"])]);
  expect(finding).toEqual({ safe: false, reason: "command is not on the safe list: rm" });
});

test("a variable assignment before the command is not accepted", () => {
  const assigned = simple("ls", [], { assignments: [{ name: "PATH", value: "/tmp", literal: true }] });
  expect(assess([assigned])).toEqual({ safe: false, reason: "variable assignment before the command" });
});

test("arguments outside the scope are rejected", () => {
  for (const path of ["/etc/passwd", "~/.ssh/id_rsa", "../secret", "a/../../secret", ".."])
    expect(isSafe("cat", [path])).toBe(false);
  for (const path of ["a.txt", "src/a.ts", "a..b", "", "^/usr/lib", "TODO: fix a/b"]) expect(isSafe("cat", [path])).toBe(true);
});

test("a pattern argument is checked by its leading directory", () => {
  const inside = recordingScope("inside");
  const patterns = [`src/${STAR}${STAR}/${STAR}.ts`, `${STAR}.md`, `/etc/${STAR}.conf`, `/${STAR}`, "a/b[0-9]/c", "docs/?.md"];
  expect(isSafe("ls", patterns, { scope: inside.scope })).toBe(true);
  expect(inside.calls.map(([path]) => path)).toEqual(["src", ".", "/etc", "/", "a", "docs"]);
  expect(isSafe("ls", [`/etc/${STAR}`])).toBe(false);
  expect(isSafe("ls", [`~/${STAR}`])).toBe(false);
  expect(isSafe("ls", [`../${STAR}.ts`])).toBe(false);
  expect(isSafe("ls", [`src/${STAR}.ts`])).toBe(true);
});

test("a parent segment after a pattern is rejected whatever the scope check says", () => {
  const permissive = recordingScope("inside");
  for (const path of [`${STAR}/../../etc/passwd`, `src/${STAR}/../../../etc`, "?/..", "[a]/../x"])
    expect(isSafe("cat", [path], { scope: permissive.scope })).toBe(false);
  expect(permissive.calls).toEqual([]);
});

test("options are skipped unless they carry a path", () => {
  expect(isSafe("ls", ["-la", "--color=auto", "-", "--sort=time", "-n5"])).toBe(true);
  expect(isSafe("grep", ["--file=patterns.txt", "x"])).toBe(true);
  expect(isSafe("grep", ["--file=sub/patterns.txt", "x"])).toBe(true);
  const outside = ["--file=/etc/shadow", "-f/etc/shadow", "-nf/etc/shadow", "-f~", "--file=~/x", "--exclude-dir=../x", "-f../x", "--dir=..", "-f.."];
  for (const option of outside) expect(isSafe("grep", [option, "x"])).toBe(false);
});

test("an option value that looks like a path goes through the scope check", () => {
  const outside = recordingScope("ask");
  expect(isSafe("grep", ["--file=/work/p.txt"], { scope: outside.scope })).toBe(false);
  expect(outside.calls).toEqual([["/work/p.txt", "read"]]);
  const inside = recordingScope("inside");
  expect(isSafe("grep", ["--file=/work/p.txt", "-f/work/q.txt", "--color=auto"], { scope: inside.scope })).toBe(true);
  expect(inside.calls).toEqual([
    ["/work/p.txt", "read"],
    ["/work/q.txt", "read"],
  ]);
});

test("after the end-of-options marker every argument is a path", () => {
  expect(isSafe("cat", ["--", "-x"])).toBe(true);
  expect(isSafe("cat", ["--", "/etc/passwd"])).toBe(false);
  expect(isSafe("cat", ["--", "-/../../etc/passwd"])).toBe(false);
  const inside = recordingScope("inside");
  expect(isSafe("cat", ["-n", "--", "--file=/etc/x", "--"], { scope: inside.scope })).toBe(true);
  expect(inside.calls.map(([path]) => path)).toEqual(["--file=/etc/x", "/etc/x", "--"]);
});

test("a path after an equals sign in an operand is checked like an argument", () => {
  expect(isSafe("echo", ["a=b", "x=sub/y", "=", "a==b"])).toBe(true);
  for (const operand of ["of=/dev/sda", "a=../x", "k=~/x", "rg=../x", "a=.."]) expect(isSafe("echo", [operand])).toBe(false);
  const outside = recordingScope("ask");
  expect(isSafe("echo", ["a=b"], { scope: outside.scope })).toBe(false);
  expect(outside.calls).toEqual([["a=b", "read"]]);
});

test("options that run another program are blocked for their command only", () => {
  expect(isSafe("rg", ["--pre", "./evil.sh", "x"])).toBe(false);
  expect(isSafe("rg", ["--pre=./evil.sh", "x"])).toBe(false);
  expect(isSafe("rg", ["--hostname-bin=evil", "x"])).toBe(false);
  expect(isSafe("rg", ["--pre-glob", "*.pdf", "x"])).toBe(true);
  expect(isSafe("grep", ["--pre", "x"])).toBe(true);
  expect(isSafe("rg", ["--pre", "x"], { blockedOptions: new Set() })).toBe(true);
});

test("the test operator that evaluates an array subscript is blocked in every position", () => {
  const subscript = "a[$(touch pwned)]";
  for (const args of [["-v", subscript], ["!", "-v", subscript], ["--", "-v", subscript], ["x", "-a", "-v", subscript], ["-R", subscript]])
    expect(isSafe("test", args)).toBe(false);
  expect(isSafe("test", ["-f", "a.txt"])).toBe(true);
  expect(isSafe("test", ["-n", subscript])).toBe(true);
  expect(isSafe("echo", ["-v", subscript])).toBe(true);
});

test("a leading pattern that could expand to an option is rejected for guarded commands", () => {
  const globbed = (commands: SimpleCommand[]): boolean => assessCommand(parsed(commands, ["glob"]), profile()).safe;
  expect(globbed([simple("rg", ["needle", STAR])])).toBe(false);
  expect(globbed([simple("rg", ["needle", "?x"])])).toBe(false);
  expect(globbed([simple("rg", ["needle", "[ab]c"])])).toBe(false);
  expect(globbed([simple("test", [STAR])])).toBe(false);
  expect(globbed([simple("touch", [`${STAR}.txt`])])).toBe(false);
  expect(globbed([simple("rg", ["needle", `src/${STAR}.ts`])])).toBe(true);
  expect(globbed([simple("rg", ["needle", "--", STAR])])).toBe(true);
  expect(globbed([simple("touch", [`./${STAR}.txt`])])).toBe(true);
  expect(globbed([simple("ls", [STAR]), simple("cat", [`${STAR}.md`])])).toBe(true);
  expect(assess([simple("rg", ["[a-z]+", "src"])]).safe).toBe(true);
  expect(assessCommand(parsed([simple("rg", ["x", STAR])], ["glob"]), profile({ blockedOptions: new Set() })).safe).toBe(true);
});

test("arguments of a write command are checked for write access", () => {
  const inside = recordingScope("inside");
  expect(assess([simple("touch", ["a.txt"]), simple("cat", ["b.txt"])], { scope: inside.scope }).safe).toBe(true);
  expect(inside.calls).toEqual([
    ["a.txt", "write"],
    ["b.txt", "read"],
  ]);
  expect(isSafe("touch", ["a.txt"], { scope: recordingScope("ask").scope })).toBe(false);
  expect(isSafe("cat", ["a.txt"], { scope: recordingScope("deny").scope })).toBe(false);
  expect(isSafe("touch", ["--reference=/etc/passwd", "a.txt"])).toBe(false);
});

test("a write redirect needs a constant target on the safe list or inside the scope", () => {
  expect(redirected(fileRedirect("out.txt", "write"))).toBe(true);
  expect(redirected(fileRedirect("/etc/passwd", "write"))).toBe(false);
  expect(redirected(fileRedirect("../out.txt", "write"))).toBe(false);
  expect(redirected(fileRedirect("out.txt", "write", false))).toBe(false);
  const outside = recordingScope("ask");
  expect(redirected(fileRedirect("/dev/null", "write"), { scope: outside.scope })).toBe(true);
  expect(redirected(fileRedirect("/dev/sda", "write"), { scope: outside.scope })).toBe(false);
  expect(outside.calls).toEqual([["/dev/sda", "write"]]);
  expect(redirected({ operator: ">", kind: "file", target: "/etc/passwd", literal: true })).toBe(false);
});

test("a read redirect needs a target inside the scope", () => {
  expect(redirected(fileRedirect("in.txt", "read"))).toBe(true);
  expect(redirected(fileRedirect("/etc/shadow", "read"))).toBe(false);
  expect(redirected(fileRedirect("/dev/null", "read"))).toBe(false);
});

test("descriptor and inline redirects are accepted only when constant", () => {
  expect(redirected({ operator: ">&", kind: "descriptor", target: "1", literal: true, descriptor: 2 })).toBe(true);
  expect(redirected({ operator: "<<", kind: "inline", target: "EOF", literal: true })).toBe(true);
  expect(redirected({ operator: "<<<", kind: "inline", target: "$X", literal: false })).toBe(false);
  expect(redirected({ operator: ">&", kind: "descriptor", target: "$FD", literal: false })).toBe(false);
});

test("the read-only profile rejects write commands and writes through redirects", () => {
  const readOnly = { readOnly: true };
  expect(assess([simple("touch", ["a.txt"])], readOnly)).toEqual({ safe: false, reason: "command writes: touch" });
  expect(isSafe("cat", ["a.txt"], readOnly)).toBe(true);
  expect(redirected(fileRedirect("out.txt", "write"), readOnly)).toBe(false);
  expect(redirected(fileRedirect("/dev/null", "write"), readOnly)).toBe(true);
  expect(redirected(fileRedirect("in.txt", "read"), readOnly)).toBe(true);
  expect(redirected(fileRedirect("/etc/shadow", "read"), readOnly)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
