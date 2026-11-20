// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PythonDecodeError,
  decodeIgnoreTail,
  decodeReplace,
  decodeUtf8,
  headCodePoints,
  isOsError,
  osErrorName,
  readChars,
  readFirstLines,
  readTextLines,
  translateNewlines,
  universalLines,
} from "../../../src/hooks/danaco/work-mode/python-io.ts";

const roots: string[] = [];
function fixture(name: string, bytes: Uint8Array): string {
  const root = mkdtempSync(join(tmpdir(), "wm-io-"));
  roots.push(root);
  const path = join(root, name);
  writeFileSync(path, bytes);
  return path;
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test("strict UTF-8 decoding keeps a leading byte order mark like Python does", () => {
  expect(decodeUtf8(Buffer.from([0xef, 0xbb, 0xbf, 0x61]))).toBe("﻿a");
});

test("strict UTF-8 decoding raises a decode error for invalid bytes", () => {
  expect(() => decodeUtf8(Buffer.from([0x61, 0xff]))).toThrow(PythonDecodeError);
  expect(new PythonDecodeError("x").name).toBe("UnicodeDecodeError");
});

test("replacing decoding substitutes invalid bytes with the replacement character", () => {
  expect(decodeReplace(Buffer.from([0x61, 0xff, 0x62]))).toBe("a�b");
});

test("ignoring decoding drops an incomplete character at the end of the data", () => {
  const bytes = Buffer.from("abó", "utf8").subarray(0, 3);
  expect(decodeIgnoreTail(bytes)).toBe("ab");
  expect(decodeIgnoreTail(Buffer.from("abc", "utf8"))).toBe("abc");
});

test("universal newlines translation converts carriage returns to line feeds", () => {
  expect(translateNewlines("a\r\nb\rc\n")).toBe("a\nb\nc\n");
});

test("splitting into lines keeps line feeds and omits the empty tail", () => {
  expect(universalLines("a\nb\n")).toEqual(["a\n", "b\n"]);
  expect(universalLines("a\nb")).toEqual(["a\n", "b"]);
  expect(universalLines("")).toEqual([]);
});

test("reading text lines translates newlines and strictly decodes the file", () => {
  expect(readTextLines(fixture("a.txt", Buffer.from("x\r\ny\rz")))).toEqual(["x\n", "y\n", "z"]);
  expect(() => readTextLines(fixture("b.txt", Buffer.from([0xff])))).toThrow(PythonDecodeError);
});

test("reading a number of characters stops at the requested count", () => {
  const path = fixture("c.txt", Buffer.from("ż".repeat(5000)));
  expect(Array.from(readChars(path, 4097)).length).toBe(4097);
  expect(headCodePoints(readChars(path, 4097), 4096).length).toBe(4096);
});

test("reading characters fails on invalid bytes inside the first eight kilobyte chunk", () => {
  const early = fixture("d.txt", Buffer.concat([Buffer.alloc(6000, 0x61), Buffer.from([0xff]), Buffer.alloc(100, 0x61)]));
  expect(() => readChars(early, 4097)).toThrow(PythonDecodeError);
});

test("reading characters ignores invalid bytes that lie beyond the chunk already satisfying the count", () => {
  const late = fixture("e.txt", Buffer.concat([Buffer.alloc(9000, 0x61), Buffer.from([0xff])]));
  expect(Array.from(readChars(late, 4097)).length).toBe(4097);
});

test("reading characters translates carriage returns", () => {
  expect(readChars(fixture("f.txt", Buffer.from("a\r\nb\rc\n")), 100)).toBe("a\nb\nc\n");
});

test("reading the first lines returns at most the requested number of lines", () => {
  const path = fixture("g.txt", Buffer.from("1\n2\n3\n4\n"));
  expect(readFirstLines(path, 2)).toEqual(["1\n", "2\n"]);
  expect(readFirstLines(path, 10)).toEqual(["1\n", "2\n", "3\n", "4\n"]);
});

test("reading the first lines treats a carriage return ending a 65536-byte chunk and the following line feed as one line ending", () => {
  const path = fixture("h.txt", Buffer.from("a".repeat(65535) + "\r\nb\r\nc\n"));
  expect(readFirstLines(path, 10).map((line) => line.length)).toEqual([65536, 2, 2]);
  expect(readFirstLines(path, 2).map((line) => line.length)).toEqual([65536, 2]);
});

test("file system errors map to the Python exception class names", () => {
  expect(osErrorName({ code: "ENOENT" })).toBe("FileNotFoundError");
  expect(osErrorName({ code: "EACCES" })).toBe("PermissionError");
  expect(osErrorName({ code: "EISDIR" })).toBe("IsADirectoryError");
  expect(osErrorName({ code: "EXXX" })).toBe("OSError");
  expect(isOsError({ code: "ENOENT" })).toBe(true);
  expect(isOsError(new Error("x"))).toBe(false);
});
