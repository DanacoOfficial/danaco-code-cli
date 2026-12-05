// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/command.test.ts
// Responsibility:   Testy walidacji poleceń dla trybu acceptEdits i rozpoznania poleceń tylko do odczytu, w tym wejść zbudowanych tak, by obejść bramkę.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  AUTO_EDIT_SAFE,
  acceptEditsOptionsFromConfig,
  baseCommand,
  isReadOnlyCommand,
  splitCommands,
  touchIsSimple,
  validateForAcceptEdits,
} from "@danaco-code-cli/engine/permissions/command.ts";
import type { CommandAnalysis, CommandAnalyzer, PathAccess, PathScopeCheck } from "@danaco-code-cli/engine/permissions/types.ts";

const BACKSLASH = "\\";
const STAR = "*";

/** Mock rozbioru zwracający gotowy wynik. */
function fixedAnalyzer(analysis: CommandAnalysis): CommandAnalyzer {
  return { analyze: () => analysis };
}

test("commands from the default list are accepted", () => {
  const accepted = [
    "ls",
    "ls -la",
    "ls -la && cat file.txt",
    "cat a.txt | grep foo | wc -l",
    "echo hello world",
    'echo "a; rm -rf /"',
    "pwd; true",
    "test -f a.txt && echo yes",
    "touch a.ts b.ts",
    "touch 'my file.txt'",
    `ls src/${STAR}.ts`,
    "grep -rn 'TODO' src",
    "head -n 5 README.md",
    "tail -f log.txt &",
    "(ls; pwd)",
    "{ ls; }",
    "! test -f x",
    "ls 2>&1",
    "ls > /dev/null",
    "ls 2>/dev/null",
    "echo hi > out.txt",
    "echo hi >> logs/out.txt",
    "cat < in.txt",
    "cat <<EOF\nhello\nEOF",
    "cat <<'EOF' > out.txt\n$(not run)\nEOF",
    "cat <<< text",
    "ls # comment",
    `ls ${BACKSLASH}\n -la`,
    "'ls' -la",
    "which ls",
    `rg --pre-glob '${STAR}.pdf' foo`,
    "wc -l -- -file",
    "echo --file=notes.txt",
    "rg foo src/",
    "rg '[a-z]+' src",
    `rg needle src/${STAR}.ts`,
    `rg needle -- ${STAR}`,
    `ls ${STAR}`,
    `cat ${STAR}.md`,
  ];
  for (const command of accepted) expect([command, validateForAcceptEdits(command)]).toEqual([command, "allow"]);
});

test("a second command glued to a safe one is not accepted", () => {
  const glued = [
    "ls; rm -rf /",
    "ls && rm -rf /",
    "ls || rm -rf /",
    "ls | sh",
    "ls |& sh",
    "ls & rm -rf /",
    "ls\nrm -rf /",
    "ls #\nrm -rf /",
    "cat <<EOF | sh\nrm -rf /\nEOF",
    "cat <<'EOF'\nx\nEOF\nrm -rf /",
    `cat <<EOF\nEO${BACKSLASH}\nF\nrm -rf /\nEOF`,
    `cat <<-EOF\n\tEO${BACKSLASH}\nF\nrm -rf /`,
    "echo $(cat <<EOF\nEOF rm -rf / )",
    "(ls; rm -rf /)",
    "{ ls; rm -rf /; }",
  ];
  for (const command of glued) expect([command, validateForAcceptEdits(command)]).toEqual([command, "passthrough"]);
});

test("substitutions and expansions disable the automatic acceptance", () => {
  const dynamic = [
    "touch $(rm -rf /)",
    "echo $(ls)",
    "echo `ls`",
    'echo "$(ls)"',
    "cat <(ls)",
    "ls >(cat)",
    "echo $HOME",
    "echo ${x:-y}",
    "echo $((1+2))",
    'echo "$x"',
    "$CMD",
    "${CMD} x",
    "cat <<< $SECRET",
    `cat $${BACKSLASH}\nHOME/.ssh/id_rsa`,
    `touch "$${BACKSLASH}\nHOME/x"`,
    'echo $"text"',
    "cat <<EOF\n$(rm -rf /)\nEOF",
  ];
  for (const command of dynamic) expect([command, validateForAcceptEdits(command)]).toEqual([command, "passthrough"]);
});

test("a disguised or wrapped command is not accepted", () => {
  const disguised = [
    "rm -rf /",
    'r""m -rf /',
    `$'${BACKSLASH}x72m' -rf /`,
    "/bin/ls",
    "./ls",
    `ls${BACKSLASH} -la`,
    "eval ls",
    "env ls",
    "sh -c ls",
    "xargs ls",
    "sudo ls",
    "command ls",
    "exec ls",
    "builtin ls",
    ">&-sh test",
    ">& -rm cat",
    "2>&-rm ls",
    "<&-bash cat",
    "PATH=/tmp ls",
    "LD_PRELOAD=./x.so cat a",
    "FOO=1",
    "a[0]=1",
  ];
  for (const command of disguised) expect([command, validateForAcceptEdits(command)]).toEqual([command, "passthrough"]);
});

test("writes and reads outside the working directory are not accepted", () => {
  const outside = [
    "echo x > /etc/passwd",
    "echo x >> ~/.bashrc",
    "echo x > ../out",
    "echo x > $OUT",
    "echo x > /dev/tcp/host/80",
    "ls &> /tmp/x",
    "(echo x) > /etc/passwd",
    "{ echo x; } > /etc/passwd",
    "> /etc/passwd",
    "cat < /etc/shadow",
    "cat /etc/passwd",
    "cat ~/.ssh/id_rsa",
    "cat ../secret",
    `cat ${STAR}/../../etc/passwd`,
    "cat -- /etc/passwd",
    "ls /",
    "head -n1 /etc/shadow",
    "grep -f/etc/shadow x",
    "grep --file=/etc/shadow x",
    "wc --files0-from=/etc/x",
    "touch /etc/x",
    "touch ../x",
    "touch ~/x",
    "touch -r /etc/passwd x",
    "echo of=/dev/sda",
    "head which rg=../x",
  ];
  for (const command of outside) expect([command, validateForAcceptEdits(command)]).toEqual([command, "passthrough"]);
});

test("options that run another program or evaluate their operand are not accepted", () => {
  const executing = [
    "rg --pre ./evil.sh x",
    "rg --pre=./evil.sh x",
    "rg --hostname-bin ./evil x",
    "test -v 'a[$(touch pwned)]'",
    "test ! -v 'a[$(touch pwned)]'",
    "test -- -v 'a[$(touch pwned)]'",
    "ls && test -R 'a[$(touch pwned)]'",
    `rg needle ${STAR}`,
    "rg needle ?x",
    `test ${STAR}`,
    `touch ${STAR}`,
  ];
  for (const command of executing) expect([command, validateForAcceptEdits(command)]).toEqual([command, "passthrough"]);
  expect(isReadOnlyCommand("test -v 'a[$(touch pwned)]'")).toBe(false);
  expect(validateForAcceptEdits("test -n 'a[$(touch pwned)]'")).toBe("allow");
});

test("an undetermined or empty command is not accepted", () => {
  const undetermined = [
    "",
    "   ",
    "# comment",
    "if true; then ls; fi",
    "for f in a; do ls; done",
    "f() { ls; }",
    "[[ -f x ]]",
    "time ls",
    "echo {a,b}",
    "ls &&",
    'ls "abc',
    "ls 'abc",
    "=ls",
    "ls ``",
    "echo $[1]",
    `echo $'${BACKSLASH}x01'`,
    `ls${String.fromCharCode(0x0d)}`,
    `ls${String.fromCharCode(0xa0)}-la`,
    `ls${String.fromCharCode(0x200b)}`,
    `ls ${"a".repeat(40000)}`,
  ];
  for (const command of undetermined) expect([command, validateForAcceptEdits(command)]).toEqual([command, "passthrough"]);
});

test("the scope check of the caller decides about paths", () => {
  const calls: [string, PathAccess][] = [];
  const scope: PathScopeCheck = (path, access) => {
    calls.push([path, access]);
    return path.startsWith("/etc") ? "ask" : "inside";
  };
  expect(validateForAcceptEdits("cat /work/a.txt && touch /work/b.txt > /work/log.txt", { scope })).toBe("allow");
  expect(calls).toEqual([
    ["/work/a.txt", "read"],
    ["/work/log.txt", "write"],
    ["/work/b.txt", "write"],
  ]);
  expect(validateForAcceptEdits("cat /etc/passwd", { scope })).toBe("passthrough");
  expect(validateForAcceptEdits("cat a.txt", { scope: () => "deny" })).toBe("passthrough");
  expect(validateForAcceptEdits("echo x > /dev/null", { scope: () => "deny" })).toBe("passthrough");
  expect(validateForAcceptEdits("true > /dev/null", { scope: () => "deny" })).toBe("allow");
});

test("a failing analyzer or scope check never yields acceptance", () => {
  const failingScope: PathScopeCheck = () => {
    throw new Error("scope failure");
  };
  const failingAnalyzer: CommandAnalyzer = {
    analyze: () => {
      throw new Error("analyzer failure");
    },
  };
  expect(validateForAcceptEdits("cat a.txt", { scope: failingScope })).toBe("passthrough");
  expect(validateForAcceptEdits("ls", { analyzer: failingAnalyzer })).toBe("passthrough");
  expect(isReadOnlyCommand("ls", { analyzer: failingAnalyzer })).toBe(false);
});

test("the analyzer passed in the options replaces the default one", () => {
  const undetermined = fixedAnalyzer({ status: "undetermined", commands: [], constructs: [], reason: "mock" });
  expect(validateForAcceptEdits("ls", { analyzer: undetermined })).toBe("passthrough");
  const safe = fixedAnalyzer({
    status: "parsed",
    commands: [{ text: "ls", name: "ls", args: [], assignments: [], redirects: [], literal: true, nested: false }],
    constructs: [],
  });
  expect(validateForAcceptEdits("anything at all", { analyzer: safe })).toBe("allow");
});

test("command sets passed in the options replace the defaults", () => {
  const options = { safeCommands: new Set(["git", "mkdir"]), writeCommands: new Set(["mkdir"]) };
  expect(validateForAcceptEdits("git status", options)).toBe("allow");
  expect(validateForAcceptEdits("mkdir build", options)).toBe("allow");
  expect(validateForAcceptEdits("mkdir /opt/build", options)).toBe("passthrough");
  expect(validateForAcceptEdits("ls", options)).toBe("passthrough");
  expect(isReadOnlyCommand("git status", options)).toBe(true);
  expect(isReadOnlyCommand("mkdir build", options)).toBe(false);
  expect(validateForAcceptEdits("ls > log.txt", { safeRedirectTargets: new Set(["log.txt"]), scope: () => "ask" })).toBe("allow");
});

test("a read-only command has no write command and no write through a redirect", () => {
  const readOnly = [
    "ls",
    "cat a.txt | grep x",
    "echo hi",
    "ls > /dev/null",
    "ls 2>&1",
    "cat < in.txt",
    "cat <<EOF\nx\nEOF",
    "test -d src && ls src",
  ];
  for (const command of readOnly) expect([command, isReadOnlyCommand(command)]).toEqual([command, true]);
  const changing = [
    "touch a.txt",
    "echo hi > out.txt",
    "ls >> out.txt",
    "ls &> out.txt",
    "cat <> f",
    "ls; touch x",
    "rm x",
    "echo $(ls)",
    "cat < /etc/passwd",
    "cat /etc/passwd",
    "if true; then ls; fi",
    "",
  ];
  for (const command of changing) expect([command, isReadOnlyCommand(command)]).toEqual([command, false]);
});

test("options are read from the PERMISSION group", () => {
  const options = acceptEditsOptionsFromConfig({
    DANACO_CODE_CLI_PERMISSION_ACCEPT_EDITS_COMMANDS: "git, mkdir",
    DANACO_CODE_CLI_PERMISSION_ACCEPT_EDITS_WRITE_COMMANDS: "mkdir",
    DANACO_CODE_CLI_PERMISSION_SAFE_REDIRECT_TARGETS: "/dev/null, /dev/stderr",
    DANACO_CODE_CLI_PERMISSION_COMMAND_MAX_CHARS: "30",
  });
  expect([...(options.safeCommands ?? [])]).toEqual(["git", "mkdir"]);
  expect([...(options.writeCommands ?? [])]).toEqual(["mkdir"]);
  expect([...(options.safeRedirectTargets ?? [])]).toEqual(["/dev/null", "/dev/stderr"]);
  expect(options.scope).toBeUndefined();
  expect(validateForAcceptEdits("git status", options)).toBe("allow");
  expect(validateForAcceptEdits("git status > /dev/stderr", options)).toBe("allow");
  expect(validateForAcceptEdits("ls", options)).toBe("passthrough");
  expect(validateForAcceptEdits("git status --short --branch --verbose", options)).toBe("passthrough");
  expect(isReadOnlyCommand("mkdir build", options)).toBe(false);
});

test("default options carry the thirteen commands and the caller's scope check", () => {
  const scope: PathScopeCheck = () => "inside";
  const options = acceptEditsOptionsFromConfig({}, scope);
  expect(options.scope).toBe(scope);
  expect([...(options.safeCommands ?? [])]).toEqual([
    "cat",
    "ls",
    "pwd",
    "echo",
    "grep",
    "rg",
    "head",
    "tail",
    "wc",
    "which",
    "true",
    "test",
    "touch",
  ]);
  expect([...(options.writeCommands ?? [])]).toEqual(["touch"]);
  expect([...(options.safeRedirectTargets ?? [])]).toEqual(["/dev/null"]);
  expect(options.analyzer?.analyze("ls").status).toBe("parsed");
  expect([...AUTO_EDIT_SAFE]).toEqual([...(options.safeCommands ?? [])]);
});

test("the segment helpers split a command line, name the base command and check a simple touch", () => {
  expect(splitCommands("ls -la && cat a | wc; pwd\n\n true || false")).toEqual(["ls -la", "cat a", "wc", "pwd", "true", "false"]);
  expect(splitCommands("  ")).toEqual([]);
  expect(baseCommand("touch a b")).toBe("touch");
  expect(baseCommand("")).toBe("");
  expect(touchIsSimple("touch a.ts 'b.ts'")).toBe(true);
  expect(touchIsSimple("touch $(rm -rf /)")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
