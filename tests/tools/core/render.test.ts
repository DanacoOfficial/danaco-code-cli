// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy renderowania wyniku: oczyszczanie tekstu, pary klucz=wartość, wiersze, JSON bez pól
// pustych oraz kontrola reguł czystego wyniku.

import { expect, test } from "bun:test";
import { isEmpty, kvValue, lintText, renderJson, renderPairs, renderRows, sanitize, scrub, withoutEmpty } from "../../../src/tools/core/index.ts";

test("scrub rewrites lone surrogates recursively and keeps valid pairs and other values", () => {
  expect(scrub("bad\udcfftxt")).toBe("bad\\xfftxt");
  expect(scrub("x\ud800y")).toBe("x�y");
  expect(scrub("emoji \u{1F600}")).toBe("emoji \u{1F600}");
  expect(scrub<Record<string, unknown>>({ "k\udc80": ["v\udc81", 5, null] })).toEqual({ "k\\x80": ["v\\x81", 5, null] });
  expect(scrub(7)).toBe(7);
});

test("sanitize strips BOM, ANSI sequences, control characters and blank lines at both ends", () => {
  expect(sanitize("﻿\n\n\x1b[31mred\x1b[0m\r\nline\x07\ttab\n\n")).toBe("red\nline\ttab");
});

test("kvValue quotes empty values and values with whitespace, equals or quotes and renders booleans as digits", () => {
  expect(kvValue(true)).toBe("1");
  expect(kvValue(false)).toBe("0");
  expect(kvValue("plain")).toBe("plain");
  expect(kvValue("")).toBe('""');
  expect(kvValue("a b")).toBe('"a b"');
  expect(kvValue('q"=\\\n')).toBe('"q\\"=\\\\\\n"');
  expect(kvValue(0)).toBe("0");
});

test("isEmpty treats null, empty string, empty array and empty object as empty but not zero or false", () => {
  for (const value of [null, undefined, "", [], {}]) expect(isEmpty(value)).toBe(true);
  for (const value of [0, false, "a", [0], { a: 1 }]) expect(isEmpty(value)).toBe(false);
});

test("renderPairs, renderRows and renderJson keep zero and false, drop empty fields and respect order", () => {
  expect(renderPairs({ exitCode: 0, name: "", n: null })).toBe("exitCode=0");
  expect(renderPairs({ a: 1, b: "x y", c: [1], d: true }, ["b", "a", "missing"])).toBe('b="x y" a=1');
  expect(renderRows([{ a: 1, b: "x" }, { a: 2 }], ["a", "b"])).toBe("1\tx\n2\t");
  expect(renderJson({ ok: true, exitCode: 0, timedOut: false, e: "" })).toBe('{"ok":true,"exitCode":0,"timedOut":false}');
  expect(renderJson({ nested: { keep: 1, drop: [] }, list: [{ x: null }] })).toBe('{"nested":{"keep":1},"list":[{}]}');
  expect(withoutEmpty([1, "", null])).toEqual([1, "", null]);
});

test("lintText reports frame violations in a fixed order and skips verbatim content and the header line", () => {
  const document = "# Tytuł strony\n\nAkapit.\n\n## Sekcja\n\n- punkt\n---\nkoniec";
  expect(lintText(document, "text", [document])).toEqual([]);
  expect(lintText(document).length).toBeGreaterThan(0);
  expect(lintText("# Nagłówek narzędzia\n" + document, "text", [document])).toContain("Markdown heading");
  expect(lintText("Sukces\n" + document, "text", document)).toEqual(["filler phrase"]);
  expect(lintText("@ etag=abc\nczysty wiersz")).toEqual([]);
  expect(lintText("# ok\n---", "markdown")).toEqual([]);
  expect(lintText("\nwiersz ")).toEqual(["blank lines at the start or end", "trailing spaces"]);
  expect(lintText("a\n\n\nb")).toEqual(["double blank line"]);
  expect(lintText("﻿x")).toEqual(["BOM character"]);
  expect(lintText("Traceback (most recent call last):")).toEqual(["exception traceback"]);
  expect(lintText("\x1b[31mx\x1b[0m")).toEqual(["ANSI sequences"]);
  expect(lintText("ok ✅")).toEqual(["pictographic symbols"]);
  expect(lintText("value=None")).toEqual(["empty field value"]);
  expect(lintText("elapsed_ms=5")).toEqual(["technical metadata in text"]);
  expect(lintText("…[+3L, file=/x]\nhint: request_id")).toEqual([]);
});
