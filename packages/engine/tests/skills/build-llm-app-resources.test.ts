// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/build-llm-app-resources.test.ts
// Responsibility:   Implements build-llm-app-resources.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bundledSkillsDirectory } from "../../src/skills/discovery.ts";

const RESOURCES = join(bundledSkillsDirectory(), "build-llm-app", "resources");

test("build-llm-app carries its reference documents", () => {
  const names = readdirSync(RESOURCES);
  expect(names.length).toBeGreaterThanOrEqual(60);
  for (const expected of ["prompt-caching.md", "streaming.md", "tool-use.md", "token-counting.md", "batches.md"]) {
    expect(names).toContain(expected);
  }
});

test("reference documents are non-empty and carry no vendor names", () => {
  for (const name of readdirSync(RESOURCES)) {
    const text = readFileSync(join(RESOURCES, name), "utf8");
    expect(text.trim().length).toBeGreaterThan(0);
    expect(/anthropic|claude|cowork/i.test(text)).toBe(false);
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
