// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/shell-parser.test.ts
// Responsibility:   Testy rozbioru poleceń powłoki: polecenia proste, przypisania, przekierowania, grupy i podstawienia oraz wejścia wrogie, które mają ukryć polecenie albo udawać rozbiór pełny.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { analyzeCommand, createCommandAnalyzer, shellLimitsFromConfig } from "@danaco-code-cli/engine/permissions/shell-parser.ts";
import type { ShellLimits } from "@danaco-code-cli/engine/permissions/shell-parser.ts";
import type { CommandAnalysis, SimpleCommand } from "@danaco-code-cli/engine/permissions/types.ts";

const LIMITS: ShellLimits = { maxChars: 32768, maxDepth: 16 };
const BACKSLASH = "\\";
const DESTRUCTIVE = "rm -rf /";

function analyze(command: string, limits: ShellLimits = LIMITS): CommandAnalysis {
  return analyzeCommand(command, limits);
}

function texts(command: string): string[] {
  return analyze(command).commands.map((item) => item.text);
}

function names(command: string): string[] {
  return analyze(command).commands.map((item) => item.name);
}

function first(command: string): SimpleCommand {
  const found = analyze(command).commands[0];
  if (found === undefined) throw new Error("no command in the analysis");
  return found;
}

test("a simple command yields its name, arguments and source text", () => {
  const analysis = analyze('git commit -m "fix bug"');
  expect(analysis).toEqual({
    status: "parsed",
    commands: [
      {
        text: 'git commit -m "fix bug"',
        name: "git",
        args: ["commit", "-m", "fix bug"],
        assignments: [],
        redirects: [],
        literal: true,
        nested: false,
      },
    ],
    constructs: [],
  });
});

test("list, pipeline and background operators split commands and are reported as constructs", () => {
  const analysis = analyze("ls && cat a || echo b; pwd | wc -l & true\nfalse");
  expect(analysis.status).toBe("parsed");
  expect(analysis.commands.map((item) => item.name)).toEqual(["ls", "cat", "echo", "pwd", "wc", "true", "false"]);
  expect(analysis.constructs).toEqual(["list", "pipeline", "background"]);
  expect(analysis.commands.every((item) => !item.nested)).toBe(true);
});

test("a command glued with any operator is a separate entry", () => {
  for (const glue of ["; ", " && ", " || ", " | ", " |& ", " & ", "\n", ";\n\n"])
    expect(texts(`ls${glue}${DESTRUCTIVE}`)).toEqual(["ls", DESTRUCTIVE]);
});

test("a command hidden in a substitution is a separate nested entry", () => {
  const cases = [
    `echo $(${DESTRUCTIVE})`,
    `echo \`${DESTRUCTIVE}\``,
    `echo "$(${DESTRUCTIVE})"`,
    `echo "\`${DESTRUCTIVE}\`"`,
    `cat <(${DESTRUCTIVE})`,
    `ls >(${DESTRUCTIVE})`,
    `echo $(echo $(${DESTRUCTIVE}))`,
    `echo \`echo ${BACKSLASH}\`${DESTRUCTIVE}${BACKSLASH}\`\``,
    `X=$(${DESTRUCTIVE}) ls`,
    `ls > $(${DESTRUCTIVE})`,
    `cat <<< $(${DESTRUCTIVE})`,
    `(ls; echo $(${DESTRUCTIVE}))`,
  ];
  for (const command of cases) {
    const analysis = analyze(command);
    const hidden = analysis.commands.find((item) => item.text === DESTRUCTIVE);
    expect(analysis.status).toBe("parsed");
    expect(hidden?.name).toBe("rm");
    expect(hidden?.nested).toBe(true);
  }
  expect(first(`echo $(${DESTRUCTIVE})`).literal).toBe(false);
  expect(analyze(`cat <(${DESTRUCTIVE})`).constructs).toEqual(["processSubstitution"]);
  expect(analyze(`echo $(${DESTRUCTIVE})`).constructs).toEqual(["commandSubstitution"]);
});

test("quoting cannot disguise the command name", () => {
  const cases = [
    'r""m -rf /',
    "'rm' -rf /",
    `r${BACKSLASH}m -rf /`,
    '"rm" "-rf" "/"',
    `$'${BACKSLASH}x72m' -rf /`,
    `r${BACKSLASH}\nm -rf /`,
    `rm -r${BACKSLASH}\nf /`,
  ];
  for (const command of cases) {
    const parsed = first(command);
    expect(parsed.name).toBe("rm");
    expect(parsed.text).toBe(DESTRUCTIVE);
    expect(parsed.args).toEqual(["-rf", "/"]);
    expect(parsed.literal).toBe(true);
  }
});

test("a command name that is not a constant is empty and not literal", () => {
  for (const command of ["$CMD -rf /", "${CMD} -rf /", "r$()m -rf /", "r$@m -rf /", "$(echo rm) -rf /", "/bin/r? -rf /"]) {
    const analysis = analyze(command);
    expect(analysis.status).toBe("parsed");
    expect(analysis.commands[0]?.name).toBe("");
    expect(analysis.commands[0]?.literal).toBe(false);
  }
  expect(first("~/bin/tool x").name).toBe("~/bin/tool");
  expect(first("~/bin/tool x").literal).toBe(true);
  expect(first('"" x').name).toBe("");
});

test("arguments that need quotes keep their source spelling in the text", () => {
  const command = first(`echo "a b" 'c*' d${BACKSLASH} e "$x" "plain" "~" ''`);
  expect(command.text).toBe(`echo "a b" 'c*' d${BACKSLASH} e "$x" plain "~" ''`);
  expect(command.args).toEqual(["a b", "c*", "d e", "$x", "plain", "~", ""]);
  expect(command.literal).toBe(false);
});

test("variable assignments before the command are separated from the text", () => {
  const analysis = analyze('FOO=bar BAR="b z" BAZ+=q cmd arg X=1');
  expect(analysis.constructs).toEqual(["assignment"]);
  expect(analysis.commands[0]).toMatchObject({
    text: "cmd arg X=1",
    name: "cmd",
    args: ["arg", "X=1"],
    assignments: [
      { name: "FOO", value: "bar", literal: true },
      { name: "BAR", value: "b z", literal: true },
      { name: "BAZ", value: "q", literal: true },
    ],
  });
  expect(first("export FOO=bar").assignments).toEqual([]);
  expect(first('"FOO"=bar').name).toBe("FOO=bar");
  expect(first('"FOO=bar" x "A=b"').text).toBe('"FOO=bar" x A=b');
  expect(first(`FOO${BACKSLASH}=bar`).assignments).toEqual([]);
});

test("an array subscript at the command position is undetermined", () => {
  for (const command of ["a[1]=x", `a[$(${DESTRUCTIVE})]=1`, "FOO=1 a[ 1 ]=x", `a[1 ; ${DESTRUCTIVE} ; 2]=x`]) {
    const analysis = analyze(command);
    expect(analysis.status).toBe("undetermined");
    expect(analysis.reason).toBe("array subscript at the command position");
  }
  expect(texts(`a[$(${DESTRUCTIVE})]=1`)).toContain(DESTRUCTIVE);
  expect(analyze("echo a[1]=x").status).toBe("parsed");
  expect(analyze('"a"[1]=x').status).toBe("parsed");
});

test("an assignment without a command is listed with an empty name", () => {
  const analysis = analyze(`FOO=$(${DESTRUCTIVE})`);
  expect(analysis.commands[0]).toMatchObject({
    text: "",
    name: "",
    assignments: [{ name: "FOO", value: `$(${DESTRUCTIVE})`, literal: false }],
  });
  expect(analysis.commands[1]?.text).toBe(DESTRUCTIVE);
});

test("file redirects carry the target, the access kind and the descriptor", () => {
  const command = first("cat < in.txt > out.txt 2>> err.log");
  expect(command.text).toBe("cat");
  expect(command.redirects).toEqual([
    { operator: "<", target: "in.txt", literal: true, kind: "file", access: "read" },
    { operator: ">", target: "out.txt", literal: true, kind: "file", access: "write" },
    { operator: ">>", target: "err.log", literal: true, kind: "file", access: "write", descriptor: 2 },
  ]);
  expect(analyze("cat < in.txt").constructs).toEqual(["redirect"]);
});

test("descriptor duplication is told apart from a write to a file", () => {
  const kinds = (command: string) => first(command).redirects.map((item) => [item.operator, item.kind, item.access]);
  expect(kinds("ls 2>&1")).toEqual([[">&", "descriptor", undefined]]);
  expect(kinds("ls >&2 <&3 2>&-")).toEqual([
    [">&", "descriptor", undefined],
    ["<&", "descriptor", undefined],
    [">&", "descriptor", undefined],
  ]);
  expect(kinds("ls >& file.txt")).toEqual([[">&", "file", "write"]]);
  expect(kinds('ls >& "2"')).toEqual([[">&", "file", "write"]]);
  expect(kinds("ls &> all.log &>> more.log")).toEqual([
    ["&>", "file", "write"],
    ["&>>", "file", "write"],
  ]);
  expect(kinds("echo x >| f")).toEqual([[">|", "file", "write"]]);
  expect(kinds("cat <> f")).toEqual([["<>", "file", "write"]]);
});

test("a word glued to a descriptor close is a command name, not a redirect target", () => {
  for (const command of [">&-rm ls", ">& -rm ls", "2>&-rm ls", "<&-rm ls", `>&${BACKSLASH}\n-rm ls`, "3>&-4>&-rm ls"]) {
    const analysis = analyze(command);
    expect(analysis.status).toBe("parsed");
    expect(analysis.commands.map((item) => item.text)).toEqual(["rm ls"]);
    expect(analysis.commands[0]?.redirects.every((item) => item.kind === "descriptor" && item.target === "-")).toBe(true);
  }
  expect(first("ls >&-rm x").args).toEqual(["rm", "x"]);
  expect(first("2>&-").redirects).toEqual([{ operator: ">&", kind: "descriptor", target: "-", literal: true, descriptor: 2 }]);
  expect(first('ls >&"-"rm').redirects[0]).toMatchObject({ kind: "file", target: "-rm", access: "write" });
});

test("a redirect target that is not a constant is not literal", () => {
  expect(first("echo x > $OUT").redirects[0]?.literal).toBe(false);
  expect(first("echo x > *.txt").redirects[0]?.literal).toBe(false);
  expect(first("echo x > $(pwd)/f").redirects[0]?.literal).toBe(false);
  expect(first('echo x > "my file"').redirects[0]).toMatchObject({ target: "my file", literal: true });
  expect(first("echo x > ~/f").redirects[0]?.literal).toBe(true);
});

test("a redirect without a command is listed so that its target is checked", () => {
  const command = first("> /etc/passwd");
  expect(command.name).toBe("");
  expect(command.redirects[0]).toMatchObject({ target: "/etc/passwd", kind: "file", access: "write" });
});

test("a here-document body is not a command and the command after it is found", () => {
  const body = analyze(`cat <<EOF\n${DESTRUCTIVE}\nEOF`);
  expect(body.status).toBe("parsed");
  expect(body.constructs).toEqual(["heredoc"]);
  expect(body.commands).toHaveLength(1);
  expect(body.commands[0]?.redirects).toEqual([{ operator: "<<", kind: "inline", target: "EOF", literal: true }]);
  expect(texts(`cat <<EOF\nbody\nEOF\n${DESTRUCTIVE}`)).toEqual(["cat", DESTRUCTIVE]);
  expect(names("cat <<EOF | sh\nrm x\nEOF")).toEqual(["cat", "sh"]);
  expect(first("cat 3<<-'END'\n\t$(id)\n\tEND").redirects[0]).toEqual({
    operator: "<<-",
    kind: "inline",
    target: "END",
    literal: true,
    descriptor: 3,
  });
});

test("a here-document terminator built from a continued line does not hide the command after it", () => {
  const joined = analyze(`cat <<EOF\nEO${BACKSLASH}\nF\n${DESTRUCTIVE}\nEOF`);
  expect(joined.status).toBe("parsed");
  expect(joined.commands.map((item) => item.text)).toEqual(["cat", DESTRUCTIVE, "EOF"]);
  const shared = analyze(`echo $(cat <<EOF\nEOF ${DESTRUCTIVE} )`);
  expect(shared.status).toBe("undetermined");
  expect(shared.reason).toBe("here-document terminator shares a line with a closing parenthesis");
  expect(shared.commands.map((item) => item.text)).toContain(DESTRUCTIVE);
});

test("an unquoted here-document with an expansion is undetermined", () => {
  const analysis = analyze(`cat <<EOF\n$(${DESTRUCTIVE})\nEOF\nls`);
  expect(analysis.status).toBe("undetermined");
  expect(analysis.reason).toBe("here-document body with an expansion");
  expect(analysis.commands.map((item) => item.name)).toEqual(["cat", "ls"]);
});

test("a here-string is an inline redirect", () => {
  const analysis = analyze('cat <<< "text" 0<<< $x');
  expect(analysis.constructs).toEqual(["herestring", "expansion"]);
  expect(analysis.commands[0]?.redirects).toEqual([
    { operator: "<<<", kind: "inline", target: "text", literal: true },
    { operator: "<<<", kind: "inline", target: "$x", literal: false, descriptor: 0 },
  ]);
});

test("subshells and groups mark their commands as nested", () => {
  const subshell = analyze("(cd /tmp && rm -rf x); ls");
  expect(subshell.status).toBe("parsed");
  expect(subshell.constructs).toEqual(["subshell", "list"]);
  expect(subshell.commands.map((item) => [item.name, item.nested])).toEqual([
    ["cd", true],
    ["rm", true],
    ["ls", false],
  ]);
  const group = analyze("{ ls; pwd; } && ( (id) )");
  expect(group.status).toBe("parsed");
  expect(group.constructs).toEqual(["group", "list", "subshell"]);
  expect(group.commands.map((item) => item.nested)).toEqual([true, true, true]);
  expect(analyze("(ls;)").status).toBe("parsed");
  expect(analyze("ls && (pwd)").status).toBe("parsed");
});

test("a redirect after a group is carried by the first command of the group", () => {
  const analysis = analyze("(echo a; echo b) > /etc/passwd 2>&1; echo c");
  expect(analysis.status).toBe("parsed");
  const targets = analysis.commands.map((item) => item.redirects.map((redirect) => redirect.target));
  expect(targets).toEqual([["/etc/passwd", "1"], [], []]);
  expect(first("(echo $(id); ls) > out.txt").redirects.map((item) => item.target)).toEqual(["out.txt"]);
  expect(analyze("() > out.txt").commands.map((item) => item.redirects.map((redirect) => redirect.target))).toEqual([["out.txt"]]);
  expect(first("{ echo a; } >> log.txt").redirects[0]?.target).toBe("log.txt");
  expect(first("( (echo a) > inner.txt ) > outer.txt").redirects.map((item) => item.target)).toEqual([
    "inner.txt",
    "outer.txt",
  ]);
});

test("a negated pipeline is parsed", () => {
  const analysis = analyze("! ls | cat");
  expect(analysis.status).toBe("parsed");
  expect(analysis.commands.map((item) => item.name)).toEqual(["ls", "cat"]);
  expect(analyze("!").status).toBe("undetermined");
});

test("a comment hides nothing past the end of its line", () => {
  expect(texts(`ls # ; ${DESTRUCTIVE}`)).toEqual(["ls"]);
  expect(texts(`ls #\n${DESTRUCTIVE}`)).toEqual(["ls", DESTRUCTIVE]);
  expect(texts(`ls # a ${BACKSLASH}\n${DESTRUCTIVE}`)).toEqual(["ls", DESTRUCTIVE]);
});

test("quoted and escaped operators stay inside one command", () => {
  const analysis = analyze(`echo "a; ${DESTRUCTIVE}" 'b && c' d${BACKSLASH};e "$(echo ')')"`);
  expect(analysis.status).toBe("parsed");
  expect(analysis.commands.map((item) => item.name)).toEqual(["echo", "echo"]);
});

test("a compound construct is undetermined and its inner commands are still listed", () => {
  const cases = [
    `if true; then ${DESTRUCTIVE}; fi`,
    `if true; then ls; else ${DESTRUCTIVE}; fi; ls`,
    `for f in a b; do ${DESTRUCTIVE}; done`,
    `while true; do ${DESTRUCTIVE}; done`,
    `until false; do ${DESTRUCTIVE}; done`,
    `select x in a; do ${DESTRUCTIVE}; done`,
    `case x in a) ${DESTRUCTIVE};; esac`,
    `[[ -f x ]] && ${DESTRUCTIVE}`,
    `time ${DESTRUCTIVE}`,
    `coproc ${DESTRUCTIVE}`,
    `((x=1)); ${DESTRUCTIVE}`,
    `for f in a; do ls; done; ${DESTRUCTIVE}`,
    `echo $(case x in a) ${DESTRUCTIVE};; esac)`,
    `echo $(if true; then ${DESTRUCTIVE}; fi)`,
  ];
  for (const command of cases) {
    const analysis = analyze(command);
    expect(analysis.status).toBe("undetermined");
    expect(analysis.reason).toStartWith("compound construct");
    expect(analysis.constructs).toContain("compound");
    expect(analysis.commands.map((item) => item.text)).toContain(DESTRUCTIVE);
  }
});

test("a function definition is undetermined", () => {
  const definition = analyze(`f() { ${DESTRUCTIVE}; }; f`);
  expect(definition.status).toBe("undetermined");
  expect(definition.reason).toBe("unexpected parenthesis");
  expect(definition.commands.map((item) => item.text)).toContain(DESTRUCTIVE);
  expect(analyze(`function f { ${DESTRUCTIVE}; }`).status).toBe("undetermined");
});

test("a redirect after a compound construct keeps its target", () => {
  const analysis = analyze("while read l; do echo; done > /etc/passwd");
  expect(analysis.status).toBe("undetermined");
  const targets = analysis.commands.flatMap((item) => item.redirects.map((redirect) => redirect.target));
  expect(targets).toEqual(["/etc/passwd"]);
});

test("brace expansion is undetermined and a lone brace word is not", () => {
  for (const command of ["echo {a,b}", "rm -rf /{etc,usr}", "{rm,-rf,/}", "echo a{1..3}", 'echo {"a",b}', "ls 3>{fd}"]) {
    const analysis = analyze(command);
    expect(analysis.status).toBe("undetermined");
    expect(analysis.reason).toBe("brace expansion");
  }
  expect(analyze("find . -name x -exec echo {} +").status).toBe("parsed");
  expect(first("echo { }").args).toEqual(["{", "}"]);
  expect(analyze("echo '{a,b}'").status).toBe("parsed");
});

test("a syntax error is undetermined and never looks complete", () => {
  const cases: [string, string][] = [
    ["ls &&", "operator without a following command"],
    ["ls |", "operator without a following command"],
    ["&& ls", "operator without a command"],
    ["| ls", "operator without a command"],
    ["ls ;; pwd", "compound construct: ;;"],
    ["ls ; ; pwd", "operator without a command"],
    ["ls )", "unbalanced group"],
    ["( ls", "unclosed group"],
    ["{ ls;", "unclosed group"],
    ["( ls; }", "unbalanced group"],
    ["()", "incomplete group"],
    ["{ }", "incomplete group"],
    ["( ls && )", "incomplete group"],
    ["ls >", "redirect without a target"],
    ["ls > ; pwd", "redirect without a target"],
    ["ls (a)", "unexpected parenthesis"],
    ["ls !(a)", "unexpected parenthesis"],
    ["a=(1 2)", "unexpected parenthesis"],
    ["(ls) pwd", "unexpected word after a group"],
    ['ls "abc', "unterminated double quote"],
  ];
  for (const [command, reason] of cases) {
    const analysis = analyze(command);
    expect(analysis.status).toBe("undetermined");
    expect(analysis.reason).toBe(reason);
  }
  expect(texts(`ls > ; ${DESTRUCTIVE}`)).toEqual(["ls", DESTRUCTIVE]);
  expect(texts(`ls && ; ${DESTRUCTIVE}`)).toEqual(["ls", DESTRUCTIVE]);
  expect(texts(`ls "abc; ${DESTRUCTIVE}`)).toEqual(["ls"]);
});

test("constructs that cannot be checked statically are undetermined with later commands listed", () => {
  const cases: [string, string][] = [
    ["echo ${x@P}", "parameter expansion is not statically checkable"],
    ["echo $((x+1))", "arithmetic expansion is not statically checkable"],
    ["echo $[1+1]", "legacy arithmetic expansion"],
    ["=ls", "zsh-specific expansion"],
    ["ls ``", "empty backtick substitution"],
    [`echo $'${BACKSLASH}x01'`, "control character in an ANSI-C quote"],
  ];
  for (const [command, reason] of cases) {
    const analysis = analyze(`${command}; ${DESTRUCTIVE}`);
    expect(analysis.status).toBe("undetermined");
    expect(analysis.reason).toBe(reason);
    expect(analysis.commands.map((item) => item.text)).toContain(DESTRUCTIVE);
  }
  expect(texts(`echo \${x:-$(${DESTRUCTIVE})}`)).toContain(DESTRUCTIVE);
  expect(texts(`echo $(( $(${DESTRUCTIVE}) ))`)).toContain(DESTRUCTIVE);
});

test("control, invisible and malformed characters make the command undetermined", () => {
  const cases: [number, string][] = [
    [0x0d, "control character"],
    [0x00, "control character"],
    [0x1b, "control character"],
    [0x7f, "control character"],
    [0xa0, "invisible or non-ASCII whitespace character"],
    [0x200b, "invisible or non-ASCII whitespace character"],
    [0x202e, "invisible or non-ASCII whitespace character"],
    [0x3000, "invisible or non-ASCII whitespace character"],
    [0xfeff, "invisible or non-ASCII whitespace character"],
    [0xd800, "lone surrogate"],
  ];
  for (const [code, reason] of cases) {
    const analysis = analyze(`ls${String.fromCharCode(code)}-la; ${DESTRUCTIVE}`);
    expect(analysis.status).toBe("undetermined");
    expect(analysis.reason).toBe(reason);
    expect(analysis.commands.map((item) => item.text)).toContain(DESTRUCTIVE);
  }
  expect(analyze(`echo za${String.fromCharCode(0x17c)}${String.fromCharCode(0xf3)}${String.fromCharCode(0x142)}`).status).toBe("parsed");
  expect(analyze("ls\t-la").status).toBe("parsed");
});

test("a command above the length limit is undetermined and read only up to the limit", () => {
  const analysis = analyze(`echo ${"a".repeat(40)}; ${DESTRUCTIVE}`, { maxChars: 10, maxDepth: 16 });
  expect(analysis.status).toBe("undetermined");
  expect(analysis.reason).toBe("command exceeds the length limit");
  expect(analysis.commands.map((item) => item.text)).toEqual(["echo aaaaa"]);
  expect(analyze("ls", { maxChars: 2, maxDepth: 16 }).status).toBe("parsed");
  expect(analyze("ls", { maxChars: Number.NaN, maxDepth: 16 }).status).toBe("undetermined");
});

test("nesting above the depth limit is undetermined", () => {
  const shallow: ShellLimits = { maxChars: 1000, maxDepth: 2 };
  expect(analyze("( ( ls ) )", shallow).status).toBe("parsed");
  const groups = analyze("( ( ( ls ) ) )", shallow);
  expect(groups.status).toBe("undetermined");
  expect(groups.reason).toBe("nesting too deep");
  expect(groups.commands.map((item) => item.text)).toEqual(["ls"]);
  expect(analyze("echo $(echo $(id))", shallow).status).toBe("parsed");
  const mixed = analyze(`echo $(echo $( (id) )); ${DESTRUCTIVE}`, shallow);
  expect(mixed.reason).toBe("nesting too deep");
  expect(mixed.commands.map((item) => item.text)).toContain(DESTRUCTIVE);
  expect(analyze(`echo $($($(id))); ${DESTRUCTIVE}`, shallow).reason).toBe("nesting too deep");
  expect(analyze("(ls)", { maxChars: 1000, maxDepth: Number.NaN }).status).toBe("undetermined");
  expect(analyze(`${"(".repeat(5000)}ls${")".repeat(5000)}`, { maxChars: 32768, maxDepth: 16 }).status).toBe("undetermined");
});

test("expansions and globs are reported as constructs", () => {
  const expansion = analyze("echo $HOME ${x:-d} $((1+2))");
  expect(expansion.status).toBe("parsed");
  expect(expansion.constructs).toEqual(["expansion"]);
  expect(expansion.commands[0]?.literal).toBe(false);
  const glob = analyze("ls *.ts src/[ab]?");
  expect(glob.constructs).toEqual(["glob"]);
  expect(glob.commands[0]?.literal).toBe(true);
  expect(glob.commands[0]?.text).toBe("ls *.ts src/[ab]?");
});

test("an empty command is parsed with no commands", () => {
  for (const command of ["", "   ", "\n\n", "# comment only"])
    expect(analyze(command)).toEqual({ status: "parsed", commands: [], constructs: [] });
});

test("the analyzer applies the limits it was created with", () => {
  const analyzer = createCommandAnalyzer({ maxChars: 5, maxDepth: 16 });
  expect(analyzer.analyze("ls").status).toBe("parsed");
  expect(analyzer.analyze("ls -la /tmp").status).toBe("undetermined");
});

test("limits come from the PERMISSION group and invalid values fall back to the defaults", () => {
  expect(shellLimitsFromConfig({})).toEqual({ maxChars: 32768, maxDepth: 16 });
  const custom = shellLimitsFromConfig({
    DANACO_CODE_CLI_PERMISSION_COMMAND_MAX_CHARS: "100",
    DANACO_CODE_CLI_PERMISSION_COMMAND_MAX_DEPTH: "2.9",
  });
  expect(custom).toEqual({ maxChars: 100, maxDepth: 2 });
  for (const value of ["0", "-5", "abc", "0.5"]) {
    const limits = shellLimitsFromConfig({
      DANACO_CODE_CLI_PERMISSION_COMMAND_MAX_CHARS: value,
      DANACO_CODE_CLI_PERMISSION_COMMAND_MAX_DEPTH: value,
    });
    expect(limits).toEqual({ maxChars: 32768, maxDepth: 16 });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
