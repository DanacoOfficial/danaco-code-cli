// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Oczekiwane wartości pochodzą z uruchomienia odpowiedników w Pythonie 3.14.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dictUpdate } from "../../../src/hooks/danaco/work-mode/python-dict.ts";
import { formatFixed, groupThousands, parseFloatText, pythonRound, toInteger } from "../../../src/hooks/danaco/work-mode/python-number.ts";
import { ProcessTimeout, decodeStrict, isDigits, makeDirectories, pythonInt, runProcess } from "../../../src/hooks/danaco/work-mode/python-process.ts";
import { PythonFloat } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

test("formatFixed rounds the exact binary value and breaks exact ties toward the even digit.", () => {
  const cases: [number, number, string][] = [
    [0.125, 2, "0.12"], [0.375, 2, "0.38"], [2.675, 2, "2.67"], [-0.0, 2, "-0.00"], [1e21, 2, "1000000000000000000000.00"], [0.5, 0, "0"], [1.5, 0, "2"], [2.5, 0, "2"],
    [1234.5, 1, "1234.5"], [-1.005, 2, "-1.00"], [0, 0, "0"], [99.995, 2, "100.00"], [1e-9, 2, "0.00"], [-0.001, 2, "-0.00"], [12345678.915, 2, "12345678.91"],
  ];
  for (const [value, digits, expected] of cases) expect(formatFixed(value, digits)).toBe(expected);
});

test("pythonRound rounds half to even like round() with one argument.", () => {
  const cases: [number, number][] = [[0.5, 0], [1.5, 2], [2.5, 2], [-0.5, 0], [-1.5, -2], [0.4999, 0], [12.5, 12], [13.5, 14]];
  for (const [value, expected] of cases) expect(pythonRound(value)).toBe(expected);
  expect(() => pythonRound(Number.NaN)).toThrow("cannot convert float NaN to integer");
  expect(() => pythonRound(Number.POSITIVE_INFINITY)).toThrow("cannot convert float infinity to integer");
});

test("parseFloatText accepts underscores, Unicode digits and special values and rejects other text.", () => {
  const accepted: [string, number][] = [["1_0", 10], ["١٢", 12], [".5", 0.5], ["5.", 5], ["1e3", 1000], [" 7 ", 7], ["+3", 3], ["-2.5", -2.5], ["inf", Infinity], ["-Infinity", -Infinity]];
  for (const [text, expected] of accepted) expect(parseFloatText(text)).toBe(expected);
  expect(Number.isNaN(parseFloatText("nan"))).toBe(true);
  for (const text of ["1__0", "_1", "1_", "0x10", "1e", "", "abc", "1 2"]) {
    expect(() => parseFloatText(text)).toThrow(`could not convert string to float: '${text}'`);
  }
});

test("pythonInt and toInteger convert text like int() and reject the inputs int() rejects.", () => {
  const accepted: [string, number][] = [[" 12 ", 12], ["+5", 5], ["-3", -3], ["1_000", 1000], ["٣", 3], ["00012", 12]];
  for (const [text, expected] of accepted) expect(pythonInt(text)).toBe(expected);
  for (const text of ["1__0", "²", "", "1.5", "0x1"]) expect(() => pythonInt(text)).toThrow(`invalid literal for int() with base 10: '${text}'`);
  expect(toInteger(true)).toBe(1);
  expect(toInteger(new PythonFloat(7))).toBe(7);
  expect(toInteger(-2.9)).toBe(-2);
  expect(() => toInteger(null)).toThrow("int() argument must be a string");
  expect(isDigits("²")).toBe(true);
  expect(isDigits("")).toBe(false);
  expect(isDigits("12a")).toBe(false);
});

test("groupThousands separates digit groups with a space and keeps the sign.", () => {
  expect(groupThousands(1234567)).toBe("1 234 567");
  expect(groupThousands(-1234567)).toBe("-1 234 567");
  expect(groupThousands(999)).toBe("999");
});

test("decodeStrict reports the first invalid byte with the position and reason of the Python decoder.", () => {
  const cases: [number[], string][] = [
    [[0x61, 0xff, 0x62], "'utf-8' codec can't decode byte 0xff in position 1: invalid start byte"],
    [[0xc3, 0x28], "'utf-8' codec can't decode byte 0xc3 in position 0: invalid continuation byte"],
    [[0xe2, 0x82], "'utf-8' codec can't decode bytes in position 0-1: unexpected end of data"],
    [[0xe2, 0x28, 0xa1], "'utf-8' codec can't decode byte 0xe2 in position 0: invalid continuation byte"],
    [[0xf0, 0x9f], "'utf-8' codec can't decode bytes in position 0-1: unexpected end of data"],
    [[0xed, 0xa0, 0x80], "'utf-8' codec can't decode byte 0xed in position 0: invalid continuation byte"],
  ];
  for (const [bytes, message] of cases) expect(() => decodeStrict(Uint8Array.from(bytes))).toThrow(message);
  expect(decodeStrict(Uint8Array.from([0x6f, 0x6b, 0x20, 0xc3, 0xa9]))).toBe("ok é");
});

test("dictUpdate merges dictionaries and pairs and raises the Python errors for other values.", () => {
  const target: PyDict = { a: 1 };
  dictUpdate(target, { b: 2 });
  dictUpdate(target, [["c", 3], "de"]);
  expect(target).toEqual({ a: 1, b: 2, c: 3, d: "e" });
  expect(() => dictUpdate({}, 5)).toThrow("'int' object is not iterable");
  expect(() => dictUpdate({}, [1])).toThrow("object is not iterable");
  expect(() => dictUpdate({}, [["x"]])).toThrow("dictionary update sequence element #0 has length 1; 2 is required");
  expect(() => dictUpdate({}, "ab")).toThrow("dictionary update sequence element #0 has length 1; 2 is required");
});

test("runProcess returns negative codes for signals, raises on timeouts and reports a missing working directory.", () => {
  expect(runProcess(["sh", "-c", "exit 3"]).returncode).toBe(3);
  expect(runProcess(["sh", "-c", "kill -9 $$"]).returncode).toBe(-9);
  expect(() => runProcess(["sleep", "5"], { timeoutSeconds: 0.2 })).toThrow(ProcessTimeout);
  expect(() => runProcess(["true"], { cwd: "/nonexistent-directory-for-test" })).toThrow();
  const input = runProcess(["cat"], { input: "dane" });
  expect(input.stdoutBytes.toString("utf-8")).toBe("dane");
});

test("makeDirectories gives only the last directory the requested mode, like os.makedirs.", () => {
  const base = mkdtempSync(join(tmpdir(), "support-"));
  try {
    const target = join(base, "one", "two");
    makeDirectories(target, 0o700);
    expect(existsSync(target)).toBe(true);
    expect(statSync(target).mode & 0o777).toBe(0o700);
    makeDirectories(target, 0o700);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
