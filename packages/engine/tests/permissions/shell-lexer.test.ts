// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/shell-lexer.test.ts
// Responsibility:   Testy leksera poleceń powłoki: cudzysłowy, znaki ucieczki, podstawienia, przekierowania, heredoc oraz wejścia, które mają ukryć polecenie przed bramką.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { tokenize } from "@danaco-code-cli/engine/permissions/shell-lexer.ts";
import type { ShellLexError, ShellToken, WordToken } from "@danaco-code-cli/engine/permissions/shell-lexer.ts";

const DEPTH = 16;
const BACKSLASH = "\\";

function tokens(source: string, depth = DEPTH): readonly ShellToken[] {
  const result = tokenize(source, depth);
  if (!result.ok) throw new Error(`unexpected lexer error: ${result.error.reason}`);
  return result.value;
}

function failure(source: string, depth = DEPTH): ShellLexError {
  const result = tokenize(source, depth);
  if (result.ok) throw new Error("expected a lexer error");
  return result.error;
}

function isWord(token: ShellToken): token is WordToken {
  return token.kind === "word";
}

function words(source: string): WordToken[] {
  return tokens(source).filter(isWord);
}

function word(source: string, index = 0): WordToken {
  const found = words(source)[index];
  if (found === undefined) throw new Error(`no word at index ${index}`);
  return found;
}

function shape(list: readonly ShellToken[]): string[] {
  return list.map((token) => {
    if (token.kind === "word") return token.value;
    if (token.kind === "operator") return token.text === "\n" ? "<nl>" : token.text;
    if (token.kind === "redirect") return `${token.descriptor ?? ""}${token.operator}`;
    return `${token.descriptor ?? ""}${token.operator}${token.delimiter}`;
  });
}

test("words and list, pipeline and background operators are separated", () => {
  expect(shape(tokens("ls -la && cat a.txt | wc -l; echo done &"))).toEqual([
    "ls",
    "-la",
    "&&",
    "cat",
    "a.txt",
    "|",
    "wc",
    "-l",
    ";",
    "echo",
    "done",
    "&",
  ]);
  expect(shape(tokens("a;;b;&c;;&d((e|&f||g)"))).toEqual(["a", ";;", "b", ";&", "c", ";;&", "d", "((", "e", "|&", "f", "||", "g", ")"]);
  expect(tokens("")).toEqual([]);
  expect(tokens("  \t ")).toEqual([]);
});

test("single quotes, double quotes and escapes are removed from the value and kept in the source", () => {
  const list = words("echo 'a b' \"c d\" e\\ f ''");
  expect(list.map((item) => item.value)).toEqual(["echo", "a b", "c d", "e f", ""]);
  expect(list.map((item) => item.source)).toEqual(["echo", "'a b'", '"c d"', "e\\ f", "''"]);
  expect(list.map((item) => item.quoted)).toEqual([false, true, true, true, true]);
});

test("a double quote unescapes only the characters the shell unescapes", () => {
  const item = word('"a\\$b\\"c\\\\d\\ne"');
  expect(item.value).toBe('a$b"c\\d\\ne');
  expect(item.features).toEqual([]);
});

test("a line continuation joins a word and disappears from the source", () => {
  expect(shape(tokens("ec\\\nho a \\\nb"))).toEqual(["echo", "a", "b"]);
  const item = word('echo "a\\\nb"', 1);
  expect(item.value).toBe("ab");
  expect(item.source).toBe('"ab"');
});

test("an ANSI-C quote is decoded", () => {
  const source = `$'a${BACKSLASH}tb${BACKSLASH}x41${BACKSLASH}101${BACKSLASH}u0041${BACKSLASH}'q${BACKSLASH}z'`;
  const item = word(source);
  expect(item.value).toBe("a\tbAAA'q\\z");
  expect(item.quoted).toBe(true);
  expect(word(`$'${BACKSLASH}x72m'`).value).toBe("rm");
});

test("an ANSI-C quote with a control character, a malformed code point or an unsupported escape is reported", () => {
  const cases: [string, string][] = [
    ["x01", "control character in an ANSI-C quote"],
    ["0", "control character in an ANSI-C quote"],
    ["uD800", "control character in an ANSI-C quote"],
    ["xff", "unsupported ANSI-C escape"],
    ["377", "unsupported ANSI-C escape"],
    ["cA", "unsupported ANSI-C escape"],
    ["U00110000", "unsupported ANSI-C escape"],
  ];
  for (const [escape, reason] of cases) expect(failure(`echo $'${BACKSLASH}${escape}'`).reason).toBe(reason);
  expect(failure("echo $'abc").reason).toBe("unterminated ANSI-C quote");
  expect(failure(`echo $'abc${BACKSLASH}`).reason).toBe("unterminated ANSI-C quote");
});

test("a comment ends at the newline and a hash inside a word is literal", () => {
  expect(shape(tokens("ls # x ; rm -rf /\ncat"))).toEqual(["ls", "<nl>", "cat"]);
  expect(shape(tokens("echo a#b"))).toEqual(["echo", "a#b"]);
  expect(shape(tokens("# only a comment"))).toEqual([]);
});

test("variable expansions are marked and keep their spelling as the value", () => {
  const list = words('echo $HOME ${HOME} ${x:-d} $1 $? "$x" ${#x} ${x%.*}');
  expect(list.slice(1).every((item) => item.features.includes("expansion"))).toBe(true);
  expect(list.map((item) => item.value)).toEqual(["echo", "$HOME", "${HOME}", "${x:-d}", "$1", "$?", "$x", "${#x}", "${x%.*}"]);
});

test("a dollar sign without a name is literal", () => {
  const list = words('echo $ a$ "$" $%');
  expect(list.map((item) => item.value)).toEqual(["echo", "$", "a$", "$", "$%"]);
  expect(list.every((item) => item.features.length === 0)).toBe(true);
});

test("a locale-translated quote is reported", () => {
  const error = failure('echo $"text"');
  expect(error.reason).toBe("locale-translated quote");
  expect(shape(error.partial)).toEqual(["echo", "text"]);
});

test("a line continuation right after a dollar sign is reported because the shell joins it into an expansion", () => {
  const cases = [
    `cat $${BACKSLASH}\nHOME/.ssh/id_rsa`,
    `cat "$${BACKSLASH}\nHOME/.ssh/id_rsa"`,
    `echo $${BACKSLASH}\n(id)`,
    `echo $${BACKSLASH}\n{HOME}`,
    `echo $${BACKSLASH}\n'c'`,
  ];
  for (const source of cases) expect(failure(source).reason).toBe("line continuation inside an expansion");
});

test("a command substitution carries the tokens of the inner command", () => {
  const outer = word("echo $(ls $(pwd))", 1);
  expect(outer.features).toEqual(["commandSubstitution"]);
  expect(outer.value).toBe("$(ls $(pwd))");
  const inner = outer.substitutions[0]?.tokens ?? [];
  expect(shape(inner)).toEqual(["ls", "$(pwd)"]);
  const innermost = inner.filter(isWord)[1]?.substitutions[0]?.tokens ?? [];
  expect(shape(innermost)).toEqual(["pwd"]);
});

test("a substitution is found inside double quotes and inside parentheses of a subshell", () => {
  expect(shape(word('echo "a $(id) b"', 1).substitutions[0]?.tokens ?? [])).toEqual(["id"]);
  expect(shape(word("echo $( (id) )", 1).substitutions[0]?.tokens ?? [])).toEqual(["(", "id", ")"]);
});

test("a backtick substitution is unescaped one level and tokenized", () => {
  const outer = word("echo `ls \\`pwd\\``", 1);
  expect(outer.features).toEqual(["commandSubstitution"]);
  const inner = outer.substitutions[0]?.tokens ?? [];
  expect(shape(inner)).toEqual(["ls", "`pwd`"]);
  expect(shape(inner.filter(isWord)[1]?.substitutions[0]?.tokens ?? [])).toEqual(["pwd"]);
  expect(shape(word('echo "`echo \\"x y\\"`"', 1).substitutions[0]?.tokens ?? [])).toEqual(["echo", "x y"]);
  expect(shape(word("echo `echo \\$x a\\b`", 1).substitutions[0]?.tokens ?? [])).toEqual(["echo", "$x", "ab"]);
});

test("a pattern parenthesis of a case construct does not close the substitution", () => {
  const list = tokens("echo $(case x in a) rm -rf /;; esac); ls");
  expect(shape(list)).toEqual(["echo", "$(case x in a) rm -rf /;; esac)", ";", "ls"]);
  const inner = list.filter(isWord)[1]?.substitutions[0]?.tokens ?? [];
  expect(shape(inner)).toEqual(["case", "x", "in", "a", ")", "rm", "-rf", "/", ";;", "esac"]);
  const nested = "$(if true; then case x in a) case y in (b) id;; esac;; esac; fi)";
  expect(shape(tokens(`echo ${nested} done`))).toEqual(["echo", nested, "done"]);
  expect(shape(tokens("echo $(echo case) $(echo 'case') $(ls; esac) done"))).toEqual([
    "echo",
    "$(echo case)",
    "$(echo 'case')",
    "$(ls; esac)",
    "done",
  ]);
  expect(failure("echo $(case x in a) ls)").reason).toBe("unterminated substitution");
});

test("a process substitution is part of a word", () => {
  const list = words("diff <(ls a) >(cat) x<(id)");
  expect(list.slice(1).map((item) => item.features)).toEqual([
    ["processSubstitution"],
    ["processSubstitution"],
    ["processSubstitution"],
  ]);
  expect(list[1]?.substitutions[0]?.kind).toBe("process");
  expect(shape(list[3]?.substitutions[0]?.tokens ?? [])).toEqual(["id"]);
});

test("arithmetic made of numbers and operators is an expansion without inner commands", () => {
  const item = word("echo $((1+2*(3-1)))", 1);
  expect(item.features).toEqual(["expansion"]);
  expect(item.substitutions).toEqual([]);
  expect(item.value).toBe("$((1+2*(3-1)))");
});

test("arithmetic with a name is reported and read as a substitution so inner commands stay visible", () => {
  const error = failure("echo $((x+1)); rm x");
  expect(error.reason).toBe("arithmetic expansion is not statically checkable");
  expect(shape(error.partial)).toEqual(["echo", "$((x+1))", ";", "rm", "x"]);
  const hidden = failure("echo $(( $(id) ))").partial.filter(isWord)[1];
  expect(hidden?.features).toContain("commandSubstitution");
  expect(failure("echo $((1+2)").reason).toBe("arithmetic expansion is not statically checkable");
  expect(failure("echo $((1+2").reason).toBe("arithmetic expansion is not statically checkable");
});

test("legacy arithmetic and zsh-only spellings are reported", () => {
  expect(failure("echo $[1+1]").reason).toBe("legacy arithmetic expansion");
  expect(failure("=ls").reason).toBe("zsh-specific expansion");
  expect(failure("ls ~[home]").reason).toBe("zsh-specific expansion");
  expect(shape(tokens('test a = b "=c"'))).toEqual(["test", "a", "=", "b", "=c"]);
});

test("redirect operators carry the descriptor written right before them", () => {
  const source = "cat <in >out 2>>err 2>&1 &>all &>>more >|f <>rw 3<&0 <<<here";
  expect(shape(tokens(source))).toEqual([
    "cat",
    "<",
    "in",
    ">",
    "out",
    "2>>",
    "err",
    "2>&",
    "1",
    "&>",
    "all",
    "&>>",
    "more",
    ">|",
    "f",
    "<>",
    "rw",
    "3<&",
    "0",
    "<<<",
    "here",
  ]);
});

test("digits are a descriptor only when unquoted and glued to the operator", () => {
  expect(shape(tokens("echo 2 >f"))).toEqual(["echo", "2", ">", "f"]);
  expect(shape(tokens("echo 2>f"))).toEqual(["echo", "2>", "f"]);
  expect(shape(tokens("echo a2>f"))).toEqual(["echo", "a2", ">", "f"]);
  expect(shape(tokens('echo "2">f'))).toEqual(["echo", "2", ">", "f"]);
  expect(shape(tokens("2147483647>f ls"))).toEqual(["2147483647>", "f", "ls"]);
  expect(shape(tokens("2147483648>f ls"))).toEqual(["2147483648", ">", "f", "ls"]);
});

test("a dash right after a duplication operator closes the descriptor and ends the redirect", () => {
  expect(shape(tokens(">&-rm ls"))).toEqual([">&-", "rm", "ls"]);
  expect(shape(tokens(">& -rm ls"))).toEqual([">&-", "rm", "ls"]);
  expect(shape(tokens(`>&${BACKSLASH}\n-rm ls`))).toEqual([">&-", "rm", "ls"]);
  expect(shape(tokens("2>&-rm"))).toEqual(["2>&-", "rm"]);
  expect(shape(tokens("<&-rm"))).toEqual(["<&-", "rm"]);
  expect(shape(tokens(">&--a"))).toEqual([">&-", "-a"]);
  expect(shape(tokens("3>&-4>&-a"))).toEqual(["3>&-", "4>&-", "a"]);
  expect(shape(tokens('>&"-"a'))).toEqual([">&", "-a"]);
  expect(shape(tokens(`>&${BACKSLASH}-a`))).toEqual([">&", "-a"]);
  expect(shape(tokens(">-a &>-b >|-c"))).toEqual([">", "-a", "&>", "-b", ">|", "-c"]);
  expect(shape(tokens(">&3-"))).toEqual([">&", "3-"]);
});

test("a here-document body is consumed and the command after it is still tokenized", () => {
  const list = tokens("cat <<EOF\nline one; rm -rf /\nline two\nEOF\nls");
  expect(shape(list)).toEqual(["cat", "<<EOF", "<nl>", "ls"]);
  const heredoc = list[1];
  expect(heredoc?.kind === "heredoc" ? heredoc.body : undefined).toBe("line one; rm -rf /\nline two");
});

test("here-document variants: tab stripping, quoted delimiter, descriptor and two bodies", () => {
  expect(shape(tokens("cat <<-EOF\n\tbody\n\tEOF\nls"))).toEqual(["cat", "<<-EOF", "<nl>", "ls"]);
  const quoted = tokens("cat <<'EOF'\n$(rm -rf /) `id`\nEOF")[1];
  expect(quoted?.kind === "heredoc" ? [quoted.quoted, quoted.body] : []).toEqual([true, "$(rm -rf /) `id`"]);
  expect(shape(tokens("cat 3<<EOF\nx\nEOF"))).toEqual(["cat", "3<<EOF", "<nl>"]);
  const two = tokens("cat <<A <<B | wc\na\nA\nb\nB\nls");
  expect(shape(two)).toEqual(["cat", "<<A", "<<B", "|", "wc", "<nl>", "ls"]);
  expect(two.flatMap((token) => (token.kind === "heredoc" ? [token.body] : []))).toEqual(["a", "b"]);
  expect(shape(tokens("echo $(cat <<EOF\nx\nEOF\n) done"))).toEqual(["echo", "$(cat <<EOF\nx\nEOF\n)", "done"]);
});

test("an unquoted here-document joins continued lines before looking for the terminator", () => {
  const joined = tokens(`cat <<EOF\nEO${BACKSLASH}\nF\nrm -rf /\nEOF`);
  expect(shape(joined)).toEqual(["cat", "<<EOF", "<nl>", "rm", "-rf", "/", "<nl>", "EOF"]);
  expect(shape(tokens(`cat <<-EOF\n\tEO${BACKSLASH}\nF\nls`))).toEqual(["cat", "<<-EOF", "<nl>", "ls"]);
  const hidden = tokens(`cat <<EOF\nfoo${BACKSLASH}\nEOF\na\nEOF\nb`);
  expect(shape(hidden)).toEqual(["cat", "<<EOF", "<nl>", "b"]);
  expect(hidden[1]?.kind === "heredoc" ? hidden[1].body : undefined).toBe("fooEOF\na");
  const escaped = tokens(`cat <<EOF\nEO${BACKSLASH}${BACKSLASH}\nF\nEOF\nls`);
  expect(shape(escaped)).toEqual(["cat", "<<EOF", "<nl>", "ls"]);
  expect(escaped[1]?.kind === "heredoc" ? escaped[1].body : undefined).toBe(`EO${BACKSLASH}${BACKSLASH}\nF`);
  const quoted = tokens(`cat <<'EOF'\nEO${BACKSLASH}\nF\nEOF\nls`);
  expect(shape(quoted)).toEqual(["cat", "<<EOF", "<nl>", "ls"]);
  expect(failure(`cat <<EOF\na${BACKSLASH}`).reason).toBe("unterminated here-document");
});

test("inside a substitution a terminator sharing its line with the closing parenthesis ends the here-document", () => {
  const after = failure("echo $(cat <<EOF\nx\nEOF) ; rm x");
  expect(after.reason).toBe("here-document terminator shares a line with a closing parenthesis");
  expect(shape(after.partial)).toEqual(["echo", "$(cat <<EOF\nx\nEOF)", ";", "rm", "x"]);
  const inside = failure("echo $(cat <<EOF\nEOF rm -rf / )").partial.filter(isWord)[1];
  expect(shape(inside?.substitutions[0]?.tokens ?? [])).toEqual(["cat", "<<EOF", "<nl>", "rm", "-rf", "/"]);
  const prefix = failure("echo $(cat <<-EOF\n\tEOFX a )\nEOF").partial.filter(isWord)[1];
  expect(shape(prefix?.substitutions[0]?.tokens ?? [])).toEqual(["cat", "<<-EOF", "<nl>", "X", "a"]);
  const empty = failure("echo $(cat <<''\nls )").partial.filter(isWord)[1];
  expect(shape(empty?.substitutions[0]?.tokens ?? [])).toEqual(["cat", "<<", "<nl>", "ls"]);
  expect(shape(tokens("cat <<EOF\nEOF ; a )\nEOF\nb"))).toEqual(["cat", "<<EOF", "<nl>", "b"]);
  expect(shape(tokens("echo `cat <<EOF\nEOF ; a )\nEOF\n` b"))).toEqual(["echo", "`cat <<EOF\nEOF ; a )\nEOF\n`", "b"]);
});

test("an unquoted here-document body with an expansion is reported with all tokens kept", () => {
  const error = failure("cat <<EOF\n$(rm -rf /)\nEOF\nrm x");
  expect(error.reason).toBe("here-document body with an expansion");
  expect(shape(error.partial)).toEqual(["cat", "<<EOF", "<nl>", "rm", "x"]);
  expect(failure("cat <<$X\n$X\n").reason).toBe("unsupported here-document delimiter");
});

test("a broken here-document is a syntax error", () => {
  expect(failure("cat <<EOF\nbody").reason).toBe("unterminated here-document");
  expect(failure("cat <<EOF").reason).toBe("unterminated here-document");
  expect(failure("cat <<\nEOF").reason).toBe("missing word");
  expect(failure("cat << >f").reason).toBe("missing word");
  expect(failure("echo $(cat <<EOF)").reason).toBe("here-document without a body inside a substitution");
  expect(failure("cat <<EOF $(echo a\n)\nb\nEOF").reason).toBe("here-document crossing a substitution");
  expect(failure("echo `cat <<EOF`").reason).toBe("unterminated here-document");
});

test("glob, tilde and brace characters are marked only when unquoted", () => {
  const list = words("ls *.ts a?b [ab] ~/x {a,b} '*' \"~\" a~b");
  expect(list.map((item) => item.features)).toEqual([[], ["glob"], ["glob"], ["glob"], ["tilde"], ["brace"], [], [], []]);
});

test("the unquoted prefix is exposed for assignment detection", () => {
  expect(word("FOO=bar").bare).toBe("FOO=bar");
  expect(word('FOO="a b"').bare).toBe("FOO=");
  expect(word('"FOO"=x').bare).toBe("");
  expect(word("FOO\\=x").bare).toBe("FOO");
  expect(word("FOO$x=y").bare).toBe("FOO");
  expect(word("a$=b").bare).toBe("a");
});

test("unterminated quotes and substitutions are syntax errors that keep earlier tokens", () => {
  const cases: [string, string][] = [
    ['ls "abc', "unterminated double quote"],
    ["ls 'abc", "unterminated single quote"],
    ["ls `abc", "unterminated backtick substitution"],
    ["ls $(abc", "unterminated substitution"],
    ["ls ${abc", "parameter expansion is not statically checkable"],
    ["ls abc\\", "trailing backslash"],
    ['ls "abc\\', "unterminated quoted text"],
  ];
  for (const [source, reason] of cases) {
    const error = failure(source);
    expect(error.reason).toBe(reason);
    expect(shape(error.partial)).toEqual(["ls"]);
  }
});

test("a parameter expansion outside the checkable forms is reported and its substitutions are extracted", () => {
  for (const body of ["x@P", "!x", "x:=y", "x=y", "x[1]", "x:1:2", "x:-$(id)"])
    expect(failure(`echo \${${body}}`).reason).toBe("parameter expansion is not statically checkable");
  const error = failure("echo ${x:-$(rm -rf /)} ${y:-`id`}; ls");
  expect(shape(error.partial)).toEqual(["echo", "${x:-$(rm -rf /)}", "${y:-`id`}", ";", "ls"]);
  const hidden = error.partial.filter(isWord)[1];
  expect(hidden?.features).toEqual(["commandSubstitution", "expansion"]);
  expect(shape(hidden?.substitutions[0]?.tokens ?? [])).toEqual(["rm", "-rf", "/"]);
  expect(shape(failure("echo ${x:-a\\}b}").partial)).toEqual(["echo", "${x:-a\\}b}"]);
  expect(failure("echo ${x:-$(id)").reason).toBe("parameter expansion is not statically checkable");
});

test("an empty backtick substitution is reported", () => {
  const error = failure("r``m -rf /");
  expect(error.reason).toBe("empty backtick substitution");
  expect(shape(error.partial)).toEqual(["r``m", "-rf", "/"]);
});

test("nesting above the limit is reported without descending and later tokens are kept", () => {
  const deep = failure("echo $($($(id))); rm x", 2);
  expect(deep.reason).toBe("nesting too deep");
  expect(shape(deep.partial)).toEqual(["echo", "$($($(id)))", ";", "rm", "x"]);
  expect(shape(failure("echo `id`; rm x", 0).partial)).toEqual(["echo", "`id`", ";", "rm", "x"]);
  expect(failure("echo ${a:-${b:-${c:-$(id)}}}; rm x", 2).partial.length).toBe(5);
  expect(failure("echo $(id", 0).reason).toBe("nesting too deep");
  expect(failure("echo $(id)", Number.NaN).reason).toBe("nesting too deep");
  expect(shape(tokens("echo $(echo $(id))", 2))).toEqual(["echo", "$(echo $(id))"]);
});

test("a flaw inside a backtick body is reported by the outer lexer", () => {
  expect(failure("echo `echo ${x@P}`").reason).toBe("parameter expansion is not statically checkable");
  expect(failure('echo `echo "abc`').reason).toBe("unterminated double quote");
});

test("recursion beyond the stack fails closed instead of throwing", () => {
  const result = tokenize("$(".repeat(200000), Number.MAX_SAFE_INTEGER);
  expect(result.ok).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
