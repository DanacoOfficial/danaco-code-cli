// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy maskowania poświadczeń, skrótu treści i porównania etag.

import { expect, test } from "bun:test";
import { MASK, etag, isUnchanged, mask, stableStringify } from "../../../src/tools/session/guard.ts";

test("mask replaces token-like name=value pairs, bearer headers and known provider tokens", () => {
  expect(mask("TOKEN=abcdef1234567890zzz")).toBe("TOKEN=" + MASK);
  expect(mask("Authorization: Bearer abcdefghijklmnop")).toBe("Authorization: " + MASK);
  expect(mask("key ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe("key " + MASK);
  expect(mask("https://user:secretpass@host/x")).toBe("https://user:" + MASK + "@host/x");
  expect(mask("mysql -u a -pTajneHaslo db")).toBe("mysql -u a -p" + MASK + " db");
  expect(mask("--password=qwertyuiop")).toBe("--password=" + MASK);
});

test("mask keeps short values, path variables and empty text unchanged", () => {
  expect(mask("TOKEN=123")).toBe("TOKEN=123");
  expect(mask("SECRET_FILE=/etc/secrets/key.pem")).toBe("SECRET_FILE=/etc/secrets/key.pem");
  expect(mask("")).toBe("");
  expect(mask("plain text without secrets")).toBe("plain text without secrets");
});

test("etag is a deterministic sha256 prefix of the given length for strings and sorted structures", () => {
  expect(etag("abc", 12)).toHaveLength(12);
  expect(etag("abc", 12)).toBe(etag("abc", 12));
  expect(etag({ b: 1, a: [1, 2] }, 12)).toBe(etag({ a: [1, 2], b: 1 }, 12));
  expect(etag("abc", 2)).toHaveLength(4);
  expect(etag("abc", 100)).toHaveLength(64);
  expect(stableStringify({ b: 1, a: null, c: undefined })).toBe('{"a":null,"b":1}');
});

test("isUnchanged accepts only a non-empty trimmed string equal to the current etag", () => {
  expect(isUnchanged(" abc ", "abc")).toBe(true);
  expect(isUnchanged("none", "abc")).toBe(false);
  expect(isUnchanged("", "abc")).toBe(false);
  expect(isUnchanged(5, "5")).toBe(false);
});
