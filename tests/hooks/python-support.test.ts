// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { pythonSplit, pythonStripChars, pythonStr, utcStamp } from "../../src/hooks/danaco/python-format.ts";
import { expandUser, expandVariables, joinPath, normalizePath } from "../../src/hooks/danaco/python-path.ts";
import { PythonRegexError, pythonRegex } from "../../src/hooks/danaco/python-regex.ts";

const ENV = { HOME: "/home/konto", DANACO_X: "wart" };

const NORMALIZE: [string, string][] = [
  ["","."],
  [".","."],
  ["..",".."],
  ["/","/"],
  ["//","//"],
  ["///","/"],
  ["////a","/a"],
  ["//a//b","//a/b"],
  ["/a/./b/../c","/a/c"],
  ["/a/b/../../..","/"],
  ["a/../..",".."],
  ["a/b/..","a"],
  ["./x","x"],
  ["../x/../y","../y"],
  ["/..","/"],
  ["/../a","/a"],
  ["a//b///c/","a/b/c"],
  ["~/x/../y","~/y"],
  ["x/./.","x"],
];

const JOIN: [string, string, string][] = [
  ["/a","b","/a/b"],
  ["/a/","b","/a/b"],
  ["","b","b"],
  ["/a","/b","/b"],
  ["a","","a/"],
  ["/a","../c","/a/../c"],
  ["rel","..","rel/.."],
];

const USER: [string, string][] = [
  ["~","/home/konto"],
  ["~/x","/home/konto/x"],
  ["~x","~x"],
  ["~/","/home/konto/"],
  ["x~","x~"],
  ["",""],
  ["/a","/a"],
  ["~//y","/home/konto//y"],
  ["~/..","/home/konto/.."],
];

const VARIABLES: [string, string][] = [
  ["$HOME/x","/home/konto/x"],
  ["${HOME}/x","/home/konto/x"],
  ["$DANACO_X","wart"],
  ["${DANACO_X}y","warty"],
  ["$NIE_MA","$NIE_MA"],
  ["${NIE_MA}","${NIE_MA}"],
  ["$","$"],
  ["$$","$$"],
  ["${","${"],
  ["$1x","$1x"],
  ["a$HOME","a/home/konto"],
  ["${}","${}"],
];

const SPLIT: [string, string[]][] = [
  ["",[]],
  ["  ",[]],
  ["a b",["a","b"]],
  [" a  b\t c\n",["a","b","c"]],
  ["a\u001cb\u001fc",["a","b","c"]],
  ["ab",["a","b"]],
  ["a b",["a","b"]],
  ["a　b c",["a","b","c"]],
  ["żółw  ćma",["żółw","ćma"]],
  ["﻿a b",["﻿a","b"]],
];

const STRIP: [string, string, string][] = [
  ["(pytest)","( )","pytest"],
  ["'x'","'\"","x"],
  ["  a  "," ","a"],
  ["","( )",""],
  ["))((","( )",""],
  ["abca","a","bc"],
  ["ąąb","ą","b"],
];

const REGEX: [string, string, string, [number, number, (string | null)[]][]][] = [
  ["^a.c$","m","abc\naxc\n",[[0,3,[]],[4,7,[]]]],
  ["^a.c$","","abc\n",[[0,3,[]]]],
  ["^a.c$","","abc\r",[]],
  ["a$","","ba\n",[[1,2,[]]]],
  ["a$","m","a\nba\n",[[0,1,[]],[3,4,[]]]],
  ["\\d+","","12 ٣٤ ² x9",[[0,2,[]],[3,5,[]],[9,10,[]]]],
  ["\\w+","","ąę_9 -x",[[0,4,[]],[6,7,[]]]],
  ["\\s+","","a\u001cbc d",[[1,2,[]],[3,4,[]],[5,6,[]]]],
  ["\\bfoo\\b","","foo fooą ąfoo foo_",[[0,3,[]]]],
  ["x{,2}y","","xxxy y",[[1,4,[]],[5,6,[]]]],
  ["a{}b","","a{}b ab",[[0,4,[]]]],
  ["a{2,}","","a aa aaa",[[2,4,[]],[5,8,[]]]],
  ["[]a]+","","]a]b",[[0,3,[]]]],
  ["[^]a]+","","]ab]",[[2,3,[]]]],
  ["(?P<n>\\w+)=(?P=n)","","a=a b=c",[[0,3,["a"]]]],
  ["(?i)stra","","STRASSE stra",[[0,4,[]],[8,12,[]]]],
  ["[\\w-]+","","a-b ą-ż",[[0,3,[]],[4,7,[]]]],
  ["\\Aab\\Z","","ab\n",[]],
  ["(?m)^\\s*#.*$","","  # c\nx\n#d\n",[[0,5,[]],[8,10,[]]]],
  ["[\\x41-\\x43]+","","ABCDabc",[[0,3,[]]]],
  ["\\x41ą","","Ą ĄA Aą",[[5,7,[]]]],
  ["(?s)a.b","","a\nb",[[0,3,[]]]],
  ["a.b","s","a\nb",[[0,3,[]]]],
  ["\\B.","","ab",[[1,2,[]]]],
  ["(a)(b)?\\1","","aa aba",[[0,2,["a",null]],[3,6,["a","b"]]]],
  ["(?#komentarz)ab","","xab",[[1,3,[]]]],
  ["{a}","","{a} a",[[0,3,[]]]],
  ["[a\\-z]+","","a-z b",[[0,3,[]]]],
  ["[\\101\\102]+","","ABC",[[0,2,[]]]],
  ["\\$\\{[^}]*\\}","","${HOME} ${}",[[0,7,[]],[8,11,[]]]],
];

/** Zamienia przesunięcie w jednostkach UTF-16 na przesunięcie w punktach kodowych. */
function codePoints(text: string, unit: number): number {
  return Array.from(text.slice(0, unit)).length;
}

test("normalizePath gives the same result as os.path.normpath", () => {
  for (const [path, expected] of NORMALIZE) expect(normalizePath(path)).toBe(expected);
});

test("joinPath gives the same result as os.path.join", () => {
  for (const [base, part, expected] of JOIN) expect(joinPath(base, part)).toBe(expected);
});

test("expandUser gives the same result as os.path.expanduser for the current user", () => {
  for (const [path, expected] of USER) expect(expandUser(path, "/home/konto")).toBe(expected);
});

test("expandUser leaves the path unchanged when the home directory is unknown", () => {
  expect(expandUser("~/x", undefined)).toBe("~/x");
});

test("expandVariables gives the same result as os.path.expandvars", () => {
  for (const [path, expected] of VARIABLES) expect(expandVariables(path, ENV)).toBe(expected);
});

test("pythonSplit splits on the same white space as str.split", () => {
  for (const [text, expected] of SPLIT) expect(pythonSplit(text)).toEqual(expected);
});

test("pythonStripChars trims the given characters from both ends like str.strip", () => {
  for (const [text, characters, expected] of STRIP) expect(pythonStripChars(text, characters)).toBe(expected);
});

test("pythonStr renders values like str for values read from JSON", () => {
  expect(pythonStr(null)).toBe("None");
  expect(pythonStr(true)).toBe("True");
  expect(pythonStr(false)).toBe("False");
  expect(pythonStr("a")).toBe("a");
  expect(pythonStr(12)).toBe("12");
});

test("utcStamp renders the time in the strftime form with the UTC suffix", () => {
  expect(utcStamp(1731960000 * 1000)).toBe("2024-11-18 20:00:00 UTC");
});

test("pythonRegex matches the same spans and groups as the re module", () => {
  for (const [source, flag, text, expected] of REGEX) {
    const pattern = pythonRegex(source, {
      multiline: flag.includes("m"),
      ignoreCase: flag.includes("i"),
      dotAll: flag.includes("s"),
      global: true,
    });
    const found = [...text.matchAll(pattern)].map((match): [number, number, (string | null)[]] => [
      codePoints(text, match.index ?? 0),
      codePoints(text, (match.index ?? 0) + match[0].length),
      match.slice(1).map((group) => group ?? null),
    ]);
    expect(found).toEqual(expected);
  }
});

test("pythonRegex reports constructs without an equivalent as an error", () => {
  expect(() => pythonRegex("(?(1)a|b)")).toThrow(PythonRegexError);
  expect(() => pythonRegex("\\q")).toThrow(PythonRegexError);
  expect(() => pythonRegex("[\\S]")).toThrow(PythonRegexError);
  expect(() => pythonRegex("(?x)a")).toThrow(PythonRegexError);
});

test("pythonRegex returns an expression that keeps no position between calls", () => {
  const pattern = pythonRegex("a");
  expect(pattern.test("a")).toBe(true);
  expect(pattern.test("a")).toBe(true);
});
