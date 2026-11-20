// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy plików zadań i składania wyjścia: zapis atomowy, kursory, odczyt okien i ogona oraz
// tryby wyjścia z limitem znaków.

import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { atomicWrite, fileLines, formatCursor, parseCursor, readChunk, readWindow, safeName, tailOf } from "../../../src/tools/shell/files.ts";
import { composeOutput, defaultOutputOptions, outputPercent } from "../../../src/tools/shell/output.ts";
import type { OutputOptions } from "../../../src/tools/shell/output.ts";
import { readShellSettings } from "../../../src/tools/shell/settings.ts";
import { openDescriptors, tempDir } from "./helpers.ts";

/** Ustawienia z wartościami domyślnymi. */
const settings = readShellSettings({});

/** Zapisuje pliki wyjścia zadania i zwraca ich ścieżki. */
function files(root: string, stdout: string, stderr = ""): { stdoutPath: string; stderrPath: string } {
  const stdoutPath = path.join(root, "stdout.txt");
  const stderrPath = path.join(root, "stderr.txt");
  fs.writeFileSync(stdoutPath, stdout);
  fs.writeFileSync(stderrPath, stderr);
  return { stdoutPath, stderrPath };
}

/** Składa wyjście z plików zadania z podanymi opcjami. */
function compose(root: string, stdout: string, stderr: string, overrides: Partial<OutputOptions> = {}, merged = false, offsets: [number, number] = [0, 0], final = true) {
  const paths = files(root, stdout, stderr);
  return composeOutput({ ...paths, merged, offsets, final, readCap: settings.READ_CAP, readHead: settings.READ_HEAD }, { ...defaultOutputOptions(settings), ...overrides });
}

test("readChunk returns only complete lines while the job runs and the unterminated tail once it is final", () => {
  const root = tempDir("chunk");
  const file = path.join(root, "out.txt");
  fs.writeFileSync(file, "a\nb\npartial");
  expect(readChunk(file, 0, 1 << 20, false)).toEqual({ text: "a\nb\n", offset: 4 });
  expect(readChunk(file, 0, 1 << 20, true)).toEqual({ text: "a\nb\npartial", offset: 11 });
  fs.writeFileSync(file, "nonewline");
  expect(readChunk(file, 0, 1 << 20, false)).toEqual({ text: "", offset: 0 });
  expect(readChunk(file, 100, 1 << 20, true)).toEqual({ text: "", offset: 9 });
});

test("readWindow skips the middle of output larger than the cap and counts the omitted lines", () => {
  const root = tempDir("window");
  const file = path.join(root, "big.txt");
  const lines = Array.from({ length: 1000 }, (_, i) => "row " + i);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const window = readWindow(file, 0, true, 2000, 500);
  expect(window.text.startsWith("row 0\n")).toBe(true);
  expect(window.text.endsWith("row 999\n")).toBe(true);
  expect(window.skipped).toBeGreaterThan(500);
  expect(window.offset).toBe(fs.statSync(file).size);
});

test("parseCursor accepts <number>.<number> and rejects other forms; formatCursor is its inverse", () => {
  expect(parseCursor("12.34")).toEqual([12, 34]);
  expect(parseCursor(" 0.0 ")).toEqual([0, 0]);
  expect(parseCursor("abc")).toBeNull();
  expect(parseCursor("1")).toBeNull();
  expect(formatCursor(5, 7)).toBe("5.7");
});

test("fileLines counts a final line without a newline and an empty file as zero", () => {
  const root = tempDir("lines");
  const file = path.join(root, "f.txt");
  fs.writeFileSync(file, "");
  expect(fileLines(file)).toBe(0);
  fs.writeFileSync(file, "a\nb\n");
  expect(fileLines(file)).toBe(2);
  fs.writeFileSync(file, "a\nb");
  expect(fileLines(file)).toBe(2);
  expect(fileLines(path.join(root, "missing"))).toBe(0);
});

test("fileLines releases the file handle when reading the last byte fails", () => {
  const directory = tempDir("lines-handle");
  const before = openDescriptors();
  for (let attempt = 0; attempt < 5; attempt++) expect(fileLines(directory)).toBe(0);
  expect(openDescriptors()).toBe(before);
});

test("atomicWrite writes through a temporary file with 0600 permissions and leaves no temp file after failure", () => {
  const root = tempDir("atomic");
  const file = path.join(root, "state.txt");
  atomicWrite(file, "value");
  expect(fs.readFileSync(file, "utf-8")).toBe("value");
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(() => atomicWrite(path.join(root, "missing", "x"), "v")).toThrow();
  expect(fs.readdirSync(root)).toEqual(["state.txt"]);
  expect(safeName("a b/c")).toBe("a_b_c");
  expect(safeName("")).toBe("session");
});

test("composeOutput in auto mode combines stdout then stderr, cleans and collapses repeats", () => {
  const root = tempDir("auto");
  const out = compose(root, "\x1b[32mgreen\x1b[0m\nx\nx\nx\nbar 10%\rbar 100%\n", "warn\n");
  expect(out.text).toBe("green\nx (×3)\nbar 100%\nwarn");
  expect(out.stdoutLines).toBe(5);
  expect(out.stderrLines).toBe(1);
  expect(out.truncated).toBe(false);
});

test("composeOutput truncation puts one marker naming the files of the shown streams between head and tail", () => {
  const root = tempDir("trunc");
  const body = Array.from({ length: 200 }, (_, i) => "line " + i).join("\n");
  const out = compose(root, body, "err", { limit: 200 });
  expect(out.truncated).toBe(true);
  const markers = out.text.split("\n").filter((line) => line.startsWith("…[+"));
  expect(markers.length).toBe(1);
  expect(markers[0]).toContain("stdout.txt," + path.join(root, "stderr.txt"));
  const onlyOut = compose(root, body, "", { limit: 200 });
  expect(onlyOut.text).toContain("file=" + path.join(root, "stdout.txt") + "]");
  expect(onlyOut.text).not.toContain("stderr.txt");
});

test("composeOutput head and tail modes keep one side and stderr, errors, summary and none modes select lines", () => {
  const root = tempDir("modes");
  const body = Array.from({ length: 50 }, (_, i) => "row " + i).join("\n");
  expect(compose(root, body, "", { mode: "head", limit: 40 }).text.startsWith("row 0\n")).toBe(true);
  expect(compose(root, body, "", { mode: "tail", limit: 40 }).text.endsWith("row 49")).toBe(true);
  expect(compose(root, "a\nError: zepsute\nb", "warn", { mode: "stderr" }).text).toBe("warn");
  expect(compose(root, "a\nError: zepsute\nb", "warn", { mode: "errors" }).text).toBe("warn\nError: zepsute");
  const summary = compose(root, body, "", { mode: "summary" });
  expect(summary.text.split("\n").length).toBe(8);
  expect(summary.truncated).toBe(true);
  const none = compose(root, body, "Error: x", { mode: "none" });
  expect(none.text).toBe("");
  expect(none.errorCount).toBe(1);
});

test("composeOutput filters to matching lines, reads incrementally from offsets and honours merge and repeats", () => {
  const root = tempDir("filter");
  expect(compose(root, "a\nWAZNE 1\nb\nWAZNE 2", "", { pattern: /WAZNE/ }).text).toBe("WAZNE 1\nWAZNE 2");
  const incremental = compose(root, "a\nb\nc\npartial", "", {}, false, [2, 0], false);
  expect(incremental.text).toBe("b\nc");
  expect(incremental.stdoutOffset).toBe(6);
  const merged = compose(root, "a\nb", "ignored", {}, true);
  expect(merged.text).toBe("a\nb");
  expect(merged.stderrLines).toBe(0);
  expect(compose(root, "x\nx", "", { repeats: false }).text).toBe("x\nx");
});

test("outputPercent takes the last regex match from the tail of the more recently written stream", () => {
  const root = tempDir("percent");
  const { stdoutPath, stderrPath } = files(root, "done 40%\n", "");
  expect(outputPercent(stdoutPath, stderrPath, /(\d+)%/g, 16384)).toBe(40);
  expect(outputPercent(stdoutPath, stderrPath, /(\d+) steps/g, 16384)).toBeNull();
  expect(tailOf(stdoutPath, 4)).toBe("40%\n");
});
