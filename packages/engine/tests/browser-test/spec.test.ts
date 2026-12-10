// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/browser-test/spec.test.ts
// Responsibility:   Implements spec.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SPECS_DIR, expandRun, isSpecFileName, loadSpecs, mintSpecId, parseSpec, runStamp, specFileNameFor } from "../../src/browser-test/spec.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const GOOD = `---
id: dt_k3xq5mwa            # minted by the helper
allow_navigation: true
timeout_ms: 90000
tags: [creates-data, smoke]
area: search
owner: team-a
---
# Search finds an article

From the landing page, search for "refund".

## Passes when
- Must: the results list shows an entry titled "Refund policy".
- Must not: the text "No articles match your search".
`;

test("a complete spec is read with every front matter key and its criteria", () => {
  const result = parseSpec(GOOD, "search-finds-an-article.md");
  if (!result.ok) throw new Error(result.errors.join("; "));
  expect(result.spec.title).toBe("Search finds an article");
  expect(result.spec.id).toBe("dt_k3xq5mwa");
  expect(result.spec.allowNavigation).toBe(true);
  expect(result.spec.timeoutMs).toBe(90000);
  expect(result.spec.tags).toEqual(["creates-data", "smoke"]);
  expect(result.spec.area).toBe("search");
  expect(result.spec.extra).toEqual({ owner: "team-a" });
  expect(result.spec.steps).toContain('search for "refund"');
  expect(result.spec.criteria).toEqual([
    { kind: "must", text: 'the results list shows an entry titled "Refund policy".' },
    { kind: "must-not", text: 'the text "No articles match your search".' },
  ]);
  expect(result.warnings).toEqual([]);
});

test("front matter is optional and an optional Steps heading is allowed", () => {
  const result = parseSpec('# Open pricing\n\n## Steps\nOpen /pricing.\n\n## Passes when\n- Must: the heading reads "Pricing".\n', "open-pricing.md");
  if (!result.ok) throw new Error(result.errors.join("; "));
  expect(result.spec.id).toBeNull();
  expect(result.spec.allowNavigation).toBe(false);
  expect(result.spec.steps).toBe("Open /pricing.");
});

test("missing parts and wrong values are reported together", () => {
  const result = parseSpec("---\ntimeout_ms: soon\ntags: nope\narea: Two Words\nallow_navigation: maybe\nid: abc\n---\nno heading here\n", "Bad Name.md");
  expect(result.ok).toBe(false);
  if (result.ok) return;
  const text = result.errors.join("\n");
  for (const part of ["file name", "timeout_ms", "tags", "area", "allow_navigation", "id must", "# heading", "## Passes when"]) expect(text).toContain(part);
  expect(parseSpec("---\nid: dt_aaaaaaaa\n# T\nsteps\n## Passes when\n- Must: x\n", "t.md").ok).toBe(false);
});

test("a spec needs steps and at least one criterion, and a URL is refused", () => {
  expect(parseSpec("# T\n## Passes when\n- Must: x\n", "t.md").ok).toBe(false);
  expect(parseSpec("# T\nDo it.\n## Passes when\nnothing\n", "t.md").ok).toBe(false);
  const url = parseSpec("# T\nOpen https://example.com/pricing.\n## Passes when\n- Must: x\n", "t.md");
  expect(url.ok).toBe(false);
  if (!url.ok) expect(url.errors.join()).toContain("URL");
});

test("vague criteria are warned about", () => {
  const result = parseSpec("# T\nOpen /home.\n## Passes when\n- Must: the page loads\n- Must: no error\n", "t.md");
  if (!result.ok) throw new Error(result.errors.join("; "));
  expect(result.warnings).toHaveLength(2);
});

test("{run} is allowed in typed values and Must lines, with a creates-data warning when untagged", () => {
  const spec = '# Add a note\nAdd a note titled "Note from run {run}".\n## Passes when\n- Must: the list shows "Note from run {run}".\n';
  const result = parseSpec(spec, "add-a-note.md");
  if (!result.ok) throw new Error(result.errors.join("; "));
  expect(result.spec.usesRun).toBe(true);
  expect(result.warnings.join()).toContain("creates-data");
  const tagged = parseSpec("---\ntags: [creates-data]\n---\n" + spec, "add-a-note.md");
  if (!tagged.ok) throw new Error(tagged.errors.join("; "));
  expect(tagged.warnings).toEqual([]);
  const oneSided = parseSpec('---\ntags: [creates-data]\n---\n# Add\nAdd "x {run}".\n## Passes when\n- Must: the list shows "x".\n', "add.md");
  if (!oneSided.ok) throw new Error(oneSided.errors.join("; "));
  expect(oneSided.warnings.join()).toContain("both");
});

test("{run} is refused in the heading, in a path and before a digit", () => {
  const heading = parseSpec("# Note {run}\nDo.\n## Passes when\n- Must: x\n", "t.md");
  const path = parseSpec("# T\nOpen /notes/{run}.\n## Passes when\n- Must: x\n", "t.md");
  const digit = parseSpec("# T\nType Item {run}-1.\n## Passes when\n- Must: shows Item {run}-1\n", "t.md");
  const space = parseSpec("---\ntags: [creates-data]\n---\n# T\nType Item {run} a.\n## Passes when\n- Must: shows Item {run} a\n", "t.md");
  expect(heading.ok).toBe(false);
  expect(path.ok).toBe(false);
  expect(digit.ok).toBe(false);
  expect(space.ok).toBe(true);
});

test("file names, ids and run stamps follow the format", () => {
  expect(isSpecFileName("search.md")).toBe(true);
  expect(isSpecFileName("_draft.md")).toBe(false);
  expect(isSpecFileName("README.md")).toBe(false);
  expect(isSpecFileName("notes.txt")).toBe(false);
  expect(specFileNameFor("Search finds an Article!")).toBe("search-finds-an-article.md");
  expect(specFileNameFor("Zażółć gęślą")).toBe("zazolc-gesla.md");
  expect(specFileNameFor("???")).toBe("spec.md");
  expect(mintSpecId(() => new Uint8Array(8))).toBe("dt_aaaaaaaa");
  expect(mintSpecId()).toMatch(/^dt_[a-z0-9]{8}$/);
  expect(runStamp(new Date(2026, 9, 17, 10, 24, 42))).toBe("1017-102442");
  expect(expandRun("a {run} b {run}", "1017-102442")).toBe("a 1017-102442 b 1017-102442");
});

test("loadSpecs reads the specs directory, skips ignored files and lists invalid ones", () => {
  const project = mkdtempSync(join(tmpdir(), "specs-"));
  roots.push(project);
  const dir = join(project, SPECS_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "good.md"), "# Good\nDo it.\n## Passes when\n- Must: x\n");
  writeFileSync(join(dir, "broken.md"), "nothing");
  writeFileSync(join(dir, "_skip.md"), "ignored");
  writeFileSync(join(dir, "README.md"), "ignored");
  const loaded = loadSpecs(project);
  expect(loaded.specs.map((spec) => spec.file)).toEqual(["good.md"]);
  expect(loaded.invalid.map((entry) => entry.file)).toEqual(["broken.md"]);
  expect(loadSpecs(join(project, "absent")).specs).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
