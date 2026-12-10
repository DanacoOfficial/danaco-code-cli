// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/builtin-templates.test.ts
// Responsibility:   Implements builtin-templates.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundledTemplatesDirectory, loadTemplates } from "../../src/agents/templates.ts";

test("every bundled agent template parses without errors", () => {
  const { templates, errors } = loadTemplates([bundledTemplatesDirectory()]);
  expect(errors).toEqual([]);
  expect(templates.map((template) => template.key).sort()).toEqual(["explainer-video", "sprint-retro-facilitator", "structured-extractor", "watchlist-scanner"]);
  for (const template of templates) expect(template.description.length, template.key).toBeGreaterThan(5);
});

test("a template of the same key in a later directory replaces the bundled one", () => {
  const user = mkdtempSync(join(tmpdir(), "tpl-"));
  try {
    const { templates } = loadTemplates([bundledTemplatesDirectory()]);
    const original = templates.find((template) => template.key === "structured-extractor");
    expect(original).toBeDefined();
    mkdirSync(user, { recursive: true });
    writeFileSync(join(user, "structured-extractor.md"), readBundled("structured-extractor.md").replace(/description:.*/, "description: user override"));
    const merged = loadTemplates([bundledTemplatesDirectory(), user]);
    expect(merged.templates.find((template) => template.key === "structured-extractor")?.description).toBe("user override");
  } finally {
    rmSync(user, { recursive: true, force: true });
  }
});

function readBundled(name: string): string {
  return require("node:fs").readFileSync(join(bundledTemplatesDirectory(), name), "utf8");
}

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
