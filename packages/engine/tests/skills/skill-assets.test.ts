// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/skill-assets.test.ts
// Responsibility:   Implements skill-assets.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bundledSkillsDirectory } from "../../src/skills/discovery.ts";

const DIRECTORIES = [join(bundledSkillsDirectory(), "artifact-design", "assets"), join(bundledSkillsDirectory(), "build-llm-app", "assets")];

test("skill asset directories carry the imported files", () => {
  expect(readdirSync(DIRECTORIES[0]!).length).toBeGreaterThanOrEqual(14);
  expect(readdirSync(DIRECTORIES[1]!).length).toBeGreaterThanOrEqual(23);
});

test("skill assets carry no vendor names and JSON assets parse", () => {
  for (const directory of DIRECTORIES) {
    for (const name of readdirSync(directory)) {
      const text = readFileSync(join(directory, name), "utf8");
      expect(/anthropic|claude|cowork/i.test(text)).toBe(false);
      if (name.endsWith(".json")) JSON.parse(text);
    }
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
