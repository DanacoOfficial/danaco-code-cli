// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/browser-test/rc.test.ts
// Responsibility:   Implements rc.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { isLocalHost, normaliseOrigin, parseBaseUrl, parseRc, readTestConfig } from "../../src/browser-test/rc.ts";

test("parseRc reads scalars, lists, maps and nested entries", () => {
  const { data, warnings } = parseRc(
    [
      "---",
      "baseUrl: http://localhost:5173   # dev server",
      'name: "a # not a comment"',
      "retries: 3",
      "headed: yes",
      "none: ~",
      "flags: [a, b, 2]",
      "inline: {x: 1, y: two}",
      "allowedOrigins:",
      "  - https://cdn.example.com",
      "  - api.example.com:8080",
      "nested:",
      "  key: value",
      "",
    ].join("\n"),
  );
  expect(warnings).toEqual([]);
  expect(data["baseUrl"]).toBe("http://localhost:5173");
  expect(data["name"]).toBe("a # not a comment");
  expect(data["retries"]).toBe(3);
  expect(data["headed"]).toBe(true);
  expect(data["none"]).toBeNull();
  expect(data["flags"]).toEqual(["a", "b", 2]);
  expect({ ...(data["inline"] as object) }).toEqual({ x: 1, y: "two" });
  expect(data["allowedOrigins"]).toEqual(["https://cdn.example.com", "api.example.com:8080"]);
  expect({ ...(data["nested"] as object) }).toEqual({ key: "value" });
});

test("parseRc refuses prototype keys and reports lines it cannot use", () => {
  const { data, warnings } = parseRc("__proto__: x\n\tbad: 1\nnot a pair\n  stray: 1\nok: 1\nlist:\n  - a\n  sub: 2\n");
  expect(Object.keys(data)).toEqual(["ok", "list"]);
  expect(warnings.join("\n")).toContain('key "__proto__" refused');
  expect(warnings.join("\n")).toContain("starts with a tab");
  expect(warnings.join("\n")).toContain("not understood");
  expect(warnings.join("\n")).toContain("unexpected indentation");
  expect(warnings.join("\n")).toContain("non-mapping");
  expect(parseRc('{"__proto__": 1}').data).toEqual({});
  expect(Object.keys(parseRc("m: {__proto__: 1, a: 2}").data["m"] as object)).toEqual(["a"]);
});

test("a key without a value and without entries is dropped", () => {
  expect(Object.keys(parseRc("empty:\nother: 1\n").data)).toEqual(["other"]);
});

test("isLocalHost recognises loopback spellings and nothing else", () => {
  for (const host of ["localhost", "LOCALHOST.", "app.localhost", "127.0.0.1", "127.8.9.1", "0.0.0.0", "::1", "[::1]", "::", "::ffff:127.0.0.1", "::ffff:7f00:1"]) expect(isLocalHost(host)).toBe(true);
  for (const host of ["example.com", "10.0.0.1", "192.168.1.5", "localhost.example.com", "::2", "", "::ffff:10.0.0.1"]) expect(isLocalHost(host)).toBe(false);
});

test("normaliseOrigin keeps origins and rejects paths, wildcards and bad ports", () => {
  expect(normaliseOrigin("HTTPS://CDN.Example.com")).toBe("https://cdn.example.com");
  expect(normaliseOrigin("https://cdn.example.com:8443")).toBe("https://cdn.example.com:8443");
  expect(normaliseOrigin("api.example.com")).toBe("api.example.com");
  expect(normaliseOrigin("api.example.com:8080")).toBe("api.example.com:8080");
  expect(normaliseOrigin("localhost:3000")).toBe("localhost:3000");
  expect(normaliseOrigin("[::1]:3000")).toBe("[::1]:3000");
  for (const bad of ["https://example.com/path", "example.com/path", "https://example.com:*", "example.com:0", "example.com:70000", "ex ample.com", "", "-bad-.com", 5, null]) expect(normaliseOrigin(bad)).toBeNull();
});

test("parseBaseUrl accepts http and https without credentials and drops the fragment", () => {
  expect(parseBaseUrl("https://staging.example.com/app#top")?.href).toBe("https://staging.example.com/app");
  expect(parseBaseUrl(" http://localhost:3000 ")?.port).toBe("3000");
  for (const bad of ["ftp://example.com", "https://user:pw@example.com", "nonsense", "", 3]) expect(parseBaseUrl(bad)).toBeNull();
});

test("readTestConfig builds the configuration with defaults and warnings", () => {
  const empty = readTestConfig("");
  expect(empty.baseUrl.href).toBe("http://localhost:3000/");
  expect(empty.baseUrlIsLocal).toBe(true);
  expect(empty.allowedOrigins).toEqual([]);
  expect(empty.browser).toBeNull();
  expect(empty.setupCommand).toBeNull();

  const full = readTestConfig(
    "baseUrl: https://preview.example.com\nallowedOrigins:\n  - https://cdn.example.com\n  - https://CDN.example.com\n  - https://bad.example.com/x\nbrowser: chrome\nsetupCommand: bun run seed\n",
  );
  expect(full.baseUrlIsLocal).toBe(false);
  expect(full.allowedOrigins).toEqual(["https://cdn.example.com"]);
  expect(full.browser).toBe("chrome");
  expect(full.setupCommand).toBe("bun run seed");
  expect(full.warnings.join()).toContain("https://bad.example.com/x");

  const bad = readTestConfig("baseUrl: ftp://x\nallowedOrigins: cdn.example.com\n");
  expect(bad.baseUrl.href).toBe("http://localhost:3000/");
  expect(bad.warnings.join()).toContain("baseUrl");
  expect(bad.allowedOrigins).toEqual(["cdn.example.com"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
