// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { ShellSyntaxError, shellWords } from "../../src/hooks/danaco/shell-words.ts";

const CASES: [string, string[] | null, string | null][] = [
  ["",[],null],
  [" ",[],null],
  ["a",["a"],null],
  ["a b",["a","b"],null],
  ["  a   b  ",["a","b"],null],
  ["a\tb\nc",["a","b","c"],null],
  ["'a b'",["a b"],null],
  ["\"a b\"",["a b"],null],
  ["''",[""],null],
  ["\"\"",[""],null],
  ["a''b",["ab"],null],
  ["a\"\"b",["ab"],null],
  ["'a'\"b\"c",["abc"],null],
  ["\\a",["a"],null],
  ["a\\ b",["a b"],null],
  ["a\\",null,"No escaped character"],
  ["\\",null,"No escaped character"],
  ["'a",null,"No closing quotation"],
  ["\"a",null,"No closing quotation"],
  ["\"a\\\"b\"",["a\"b"],null],
  ["\"a\\b\"",["a\\b"],null],
  ["\"a\\$b\"",["a\\$b"],null],
  ["'a\\b'",["a\\b"],null],
  ["'a\\'b'",null,"No closing quotation"],
  ["\"\\\\\"",["\\"],null],
  ["\"\\\"",null,"No closing quotation"],
  ["a\\'b",["a'b"],null],
  ["git commit -m \"msg with spaces\" -a",["git","commit","-m","msg with spaces","-a"],null],
  ["git commit -am 'x y'",["git","commit","-am","x y"],null],
  ["git commit -m \"a\" -m \"b\"",["git","commit","-m","a","-m","b"],null],
  ["git commit -m\"x\"",["git","commit","-mx"],null],
  ["git commit --message=\"x y\"",["git","commit","--message=x y"],null],
  ["echo 'it'\"'\"'s'",["echo","it's"],null],
  ["echo \"$(cat <<EOF\nline\nEOF\n)\"",["echo","$(cat <<EOF\nline\nEOF\n)"],null],
  ["a;b",["a;b"],null],
  ["a && b",["a","&&","b"],null],
  ["a | b",["a","|","b"],null],
  ["ąę ćż",["ąę","ćż"],null],
  ["\"ąę ćż\"",["ąę ćż"],null],
  ["a\\\nb",["a\nb"],null],
  ["x=1 y='2 3' z=\"4 5\"",["x=1","y=2 3","z=4 5"],null],
  ["-m",["-m"],null],
  ["''a",["a"],null],
  ["a''",["a"],null],
  [" '' ",[""],null],
  ["\"\" \"\"",["",""],null],
  ["a\\\\b",["a\\b"],null],
  ["a\\\\\\ b",["a\\ b"],null],
  ["\"a b\"c\"d e\"",["a bcd e"],null],
  ["'a'b'c d'",["abc d"],null],
  ["\\\"",["\""],null],
  ["\\'",["'"],null],
  ["'\\'",["\\"],null],
  ["\"'\"",["'"],null],
  ["'\"'",["\""],null],
  ["a b\\",null,"No escaped character"],
  ["\"a b\\",null,"No escaped character"],
  [" \tabx",["abx"],null],
  ["\\",null,"No escaped character"],
  ["\n\n\"b b\\",null,"No escaped character"],
  ["'b\t\n ' ",["b\t\n "],null],
  [" \" ax\tx",null,"No closing quotation"],
  ["ax  \n\t\\",null,"No escaped character"],
  [" \taa \t\n\\b",["aa","b"],null],
  ["'b\\x \n\"ab",null,"No closing quotation"],
  [" 'b\\",null,"No closing quotation"],
  ["x\"\"'bxa \"'",["xbxa \""],null],
  ["\\x \nx",["x","x"],null],
  ["\\",null,"No escaped character"],
  ["b\"",null,"No closing quotation"],
  ["\nb\n\\\\\"\tb\\",null,"No escaped character"],
  ["xaxx a'",null,"No closing quotation"],
  ["\\\nax\t\n\\bx",["\nax","bx"],null],
  ["b",["b"],null],
  ["\n \" a\\",null,"No escaped character"],
  ["\"",null,"No closing quotation"],
];

test("shellWords gives the same words and errors as shlex.split in POSIX mode", () => {
  for (const [command, words, error] of CASES) {
    if (error === null) expect(shellWords(command)).toEqual(words as string[]);
    else expect(() => shellWords(command)).toThrow(new ShellSyntaxError(error));
  }
});

test("shellWords keeps an empty quoted string as an empty word", () => {
  expect(shellWords("a '' b")).toEqual(["a", "", "b"]);
});

test("shellWords reports an unclosed quotation and a trailing backslash", () => {
  expect(() => shellWords("echo 'a")).toThrow("No closing quotation");
  expect(() => shellWords("echo a\\")).toThrow("No escaped character");
});
