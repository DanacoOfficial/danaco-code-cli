// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy generatora kopii wbudowanych zasobów: deterministyczność wyniku, kolejność wpisów,
// zapis danych binarnych w base64 oraz poprawność wygenerowanego modułu.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { RESOURCE_PATTERNS, collectResources, generateModule } from "../../scripts/embed-resources.ts";

const REPOSITORY_SOURCES = join(import.meta.dir, "..", "..", "src");
const ALL_FILES = ["**/*"];

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-embed-"));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function place(root: string, relative: string, content: string | Uint8Array): void {
  const path = join(root, ...relative.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

test("generation is deterministic for the same resources regardless of creation order", () => {
  const first = join(workspace, "first");
  const second = join(workspace, "second");
  const files: [string, string][] = [
    ["b/two.md", "drugi\n"],
    ["a/one.json", '{"a":1}\n'],
    ["c/three.txt", "trzeci\n"],
  ];
  for (const [path, content] of files) place(first, path, content);
  for (const [path, content] of [...files].reverse()) place(second, path, content);
  const left = generateModule(first, ALL_FILES);
  const right = generateModule(second, ALL_FILES);
  expect(left.source).toBe(right.source);
  expect(generateModule(first, ALL_FILES).source).toBe(left.source);
});

test("generation from the repository sources is repeatable and sorted by logical path", () => {
  const entries = collectResources(REPOSITORY_SOURCES);
  const paths = entries.map((entry) => entry.logicalPath);
  expect(paths.length).toBeGreaterThan(100);
  expect([...paths].sort()).toEqual(paths);
  expect(new Set(paths).size).toBe(paths.length);
  expect(generateModule(REPOSITORY_SOURCES).source).toBe(generateModule(REPOSITORY_SOURCES).source);
});

test("the module carries a generated-file header and a footer", () => {
  place(workspace, "x/readme.md", "treść\n");
  const { source } = generateModule(workspace, ALL_FILES);
  expect(source.startsWith("// Danaco Agent [danaco-agent-5-0]")).toBe(true);
  expect(source).toContain("PLIK WYGENEROWANY");
  expect(source).toContain("Liczba zasobów: 1 (tekstowych: 1, binarnych: 0).");
  expect(source.trimEnd().endsWith("// -----------------------------------------------------------------------------")).toBe(true);
  expect(source).toContain("Koniec pliku.");
});

test("text resources are stored verbatim and binary resources as base64", async () => {
  const bytes = new Uint8Array([0, 1, 2, 128, 254, 255]);
  place(workspace, "dane/opis.md", "Zażółć gęślą jaźń\r\nwiersz drugi\n");
  place(workspace, "dane/blob.bin", bytes);
  const generated = generateModule(workspace, ALL_FILES);
  expect(generated.textCount).toBe(1);
  expect(generated.binaryCount).toBe(1);
  const modulePath = join(workspace, "generated-module.ts");
  writeFileSync(modulePath, generated.source);
  const loaded = (await import(modulePath)) as {
    EMBEDDED_TEXT_RESOURCES: Record<string, string>;
    EMBEDDED_BINARY_RESOURCES: Record<string, string>;
  };
  expect(loaded.EMBEDDED_TEXT_RESOURCES["dane/opis.md"]).toBe("Zażółć gęślą jaźń\r\nwiersz drugi\n");
  expect(new Uint8Array(Buffer.from(loaded.EMBEDDED_BINARY_RESOURCES["dane/blob.bin"] ?? "", "base64"))).toEqual(bytes);
});

test("an empty resource set yields a valid module with empty maps", async () => {
  const generated = generateModule(workspace, ALL_FILES);
  expect(generated.textCount + generated.binaryCount).toBe(0);
  const modulePath = join(workspace, "empty-module.ts");
  writeFileSync(modulePath, generated.source);
  const loaded = (await import(modulePath)) as { EMBEDDED_TEXT_RESOURCES: object; EMBEDDED_BINARY_RESOURCES: object };
  expect(Object.keys(loaded.EMBEDDED_TEXT_RESOURCES)).toEqual([]);
  expect(Object.keys(loaded.EMBEDDED_BINARY_RESOURCES)).toEqual([]);
});

test("the default patterns cover the plugins, guides, data, and assistant files", () => {
  const paths = collectResources(REPOSITORY_SOURCES, RESOURCE_PATTERNS).map((entry) => entry.logicalPath);
  const has = (prefix: string): boolean => paths.some((path) => path.startsWith(prefix));
  expect(has("tools/native/plugins/")).toBe(true);
  expect(has("tools/native/vm/guides/")).toBe(true);
  expect(has("tools/native/programs/data/")).toBe(true);
  expect(has("tools/native/sub-assist/")).toBe(true);
  expect(paths).toContain("tools/native/IMPORT.json");
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
