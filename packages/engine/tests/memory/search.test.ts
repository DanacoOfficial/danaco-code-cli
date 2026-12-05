// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/search.test.ts
// Responsibility:   Testy wyszukiwania w pamięci: tokenizacja, ranking BM25, zastępowanie i usuwanie dokumentów oraz wyróżnienia fragmentów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { Bm25Index, highlight, tokenize } from "@danaco-code-cli/engine/memory/search.ts";

test("tokenization lowercases and keeps letters and digits of any script", () => {
  expect(tokenize("Zażółć gęślą JAŹŃ, v2.0 — données!")).toEqual(["zażółć", "gęślą", "jaźń", "v2", "0", "données"]);
  expect(tokenize("   ")).toEqual([]);
});

test("search ranks documents with rarer matching terms higher and returns highlights", () => {
  const index = new Bm25Index();
  index.add({ id: "a", text: "The database tests must use a real database" });
  index.add({ id: "b", text: "Prefer terse responses without summaries" });
  index.add({ id: "c", text: "Database migrations run nightly" });
  const hits = index.search("database tests");
  expect(hits[0]?.id).toBe("a");
  expect(hits.map((hit) => hit.id)).toEqual(["a", "c"]);
  expect(hits[0]?.highlights[0]).toContain("**database**");
  expect(hits[0]?.highlights[1]).toContain("**tests**");
  expect(index.search("")).toEqual([]);
  expect(index.search("unknownword")).toEqual([]);
  expect(index.size).toBe(3);
});

test("adding a document with the same id replaces it, removal updates the index and limit caps the results", () => {
  const index = new Bm25Index();
  index.add({ id: "x", text: "alpha beta" });
  index.add({ id: "x", text: "gamma" });
  expect(index.search("alpha")).toEqual([]);
  expect(index.search("gamma")[0]?.id).toBe("x");
  index.add({ id: "y", text: "gamma gamma" });
  index.add({ id: "z", text: "gamma delta" });
  expect(index.search("gamma", 2).length).toBe(2);
  expect(index.remove("x")).toBe(true);
  expect(index.remove("x")).toBe(false);
  expect(index.search("gamma").map((hit) => hit.id)).not.toContain("x");
  expect(index.size).toBe(2);
});

test("highlight marks the first occurrence and trims long context with ellipses", () => {
  const long = "a".repeat(100) + " needle " + "b".repeat(100);
  const [snippet] = highlight(long, ["needle"]);
  expect(snippet?.startsWith("…")).toBe(true);
  expect(snippet?.endsWith("…")).toBe(true);
  expect(snippet).toContain("**needle**");
  expect(highlight("short", ["missing"])).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
