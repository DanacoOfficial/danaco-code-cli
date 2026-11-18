// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przetwarzania tekstu wyjścia: czyszczenie, cięcie na głowę i ogon, filtr, wiersze błędów
// i procent postępu.

import { expect, test } from "bun:test";
import {
  cleanText,
  collapseCr,
  collapseRepeats,
  compileProgressRegex,
  errorLines,
  filterText,
  formatDurationCompact,
  hhmmss,
  kvValue,
  percentFrom,
  regexPercent,
  splitHeadTail,
  stripAnsi,
} from "../../../src/tools/shell/text.ts";

test("stripAnsi removes colours, cursor moves and the window title while leaving plain text untouched", () => {
  expect(stripAnsi("\x1b[31mred\x1b[0m \x1b[2Kline \x1b]0;title\x07done")).toBe("red line done");
  expect(stripAnsi("plain")).toBe("plain");
});

test("collapseCr keeps the last version of a redrawn line and treats CRLF as a plain line end", () => {
  expect(collapseCr("progress 10%\rprogress 100%\n")).toBe("progress 100%\n");
  expect(collapseCr("ab\rc")).toBe("cb");
  expect(collapseCr("a\r\nb")).toBe("a\nb");
  expect(collapseCr("no cr")).toBe("no cr");
});

test("collapseRepeats marks runs of identical non-empty lines and leaves blank lines alone", () => {
  expect(collapseRepeats("x\nx\nx\ny\n\n\nz")).toBe("x (×3)\ny\n\n\nz");
  expect(collapseRepeats("a\nb")).toBe("a\nb");
});

test("cleanText applies only the enabled cleaning steps", () => {
  const raw = "\x1b[1mx\rx\nx\n";
  expect(cleanText(raw)).toBe("x (×2)\n");
  expect(cleanText(raw, { ansi: false, cr: false, repeats: false })).toBe(raw);
  expect(cleanText(raw, { repeats: false })).toBe("x\nx\n");
});

test("formatDurationCompact uses one decimal with an s suffix and a marker below 50 ms", () => {
  expect(formatDurationCompact(10)).toBe("<0.1s");
  expect(formatDurationCompact(1234)).toBe("1.2s");
  expect(hhmmss(3661)).toBe("01:01:01");
});

test("splitHeadTail returns short text whole and otherwise cuts 3/8 head and 5/8 tail on line boundaries", () => {
  expect(splitHeadTail("short", 100)).toEqual({ head: "short", tail: "", omitted: 0 });
  const text = Array.from({ length: 100 }, (_, i) => "line-" + String(i).padStart(3, "0")).join("\n");
  const split = splitHeadTail(text, 160);
  expect(split.head.endsWith("\n")).toBe(false);
  expect(split.head.length).toBeLessThanOrEqual(60);
  expect(split.tail.length).toBeLessThanOrEqual(100);
  expect(split.tail.startsWith("line-")).toBe(true);
  expect(split.omitted).toBeGreaterThan(0);
  expect(splitHeadTail(text, 160, 1.0).tail).toBe("");
  expect(splitHeadTail(text, 160, 0.0).head).toBe("");
});

test("filterText keeps matching lines with context, separates segments with -- and caps matches", () => {
  const text = "a\nWAZNE 1\nb\nc\nd\nWAZNE 2\ne";
  expect(filterText(text, /WAZNE/)).toBe("WAZNE 1\nWAZNE 2");
  expect(filterText(text, /WAZNE/, 1)).toBe("a\nWAZNE 1\nb\n--\nd\nWAZNE 2\ne");
  expect(filterText("m\nm\nm", /m/, 0, 2)).toBe("m\nm");
});

test("errorLines recognises English and Polish error keywords", () => {
  expect(errorLines("ok\nError: boom\nbłąd zapisu\nNo such file\nfine")).toEqual(["Error: boom", "błąd zapisu", "No such file"]);
});

test("percentFrom reads the last percentage from the progress text first and only accepts 0 to 100", () => {
  expect(percentFrom("", "step 20%\nstep 45%")).toBe(45);
  expect(percentFrom("done 99%", "step 45%")).toBe(99);
  expect(percentFrom("ratio 250%")).toBeNull();
  expect(percentFrom("no numbers")).toBeNull();
});

test("compileProgressRegex returns null for empty, too long and invalid expressions", () => {
  expect(compileProgressRegex("", 200)).toBeNull();
  expect(compileProgressRegex("x".repeat(201), 200)).toBeNull();
  expect(compileProgressRegex("(", 200)).toBeNull();
  expect(compileProgressRegex("(\\d+)%", 200)).not.toBeNull();
});

test("regexPercent takes the last numeric group 1, caps at 100 and ignores patterns without a group", () => {
  expect(regexPercent("at 10%\nat 33,5%", /(\d+(?:,\d+)?)%/)).toBe(33.5);
  expect(regexPercent("at 250%", /(\d+)%/)).toBe(100);
  expect(regexPercent("at 10%", /\d+%/)).toBeNull();
  expect(regexPercent("none", /(\d+)%/)).toBeNull();
});

test("kvValue quotes values with whitespace, equals or quotes and renders booleans as 1 or 0", () => {
  expect(kvValue("plain")).toBe("plain");
  expect(kvValue("two words")).toBe('"two words"');
  expect(kvValue('a"b')).toBe('"a\\"b"');
  expect(kvValue("")).toBe('""');
  expect(kvValue(true)).toBe("1");
  expect(kvValue(false)).toBe("0");
});
