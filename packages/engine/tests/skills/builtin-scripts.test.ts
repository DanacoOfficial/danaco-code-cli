// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/builtin-scripts.test.ts
// Responsibility:   Implements builtin-scripts.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bundledSkillsDirectory } from "../../src/skills/discovery.ts";

const TEMPLATES = new Set(["check.mjs"]);

function scripts(): string[] {
  const root = bundledSkillsDirectory();
  const found: string[] = [];
  for (const skill of readdirSync(root, { withFileTypes: true })) {
    if (!skill.isDirectory()) continue;
    const dir = join(root, skill.name, "scripts");
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) if (name.endsWith(".mjs") && !TEMPLATES.has(name)) found.push(join(dir, name));
  }
  return found;
}

test("bundled skill scripts are present", () => {
  expect(scripts().length).toBeGreaterThanOrEqual(40);
});

test("every bundled skill script parses as an ES module", () => {
  const failures: string[] = [];
  for (const file of scripts()) {
    const proc = Bun.spawnSync(["node", "--check", file]);
    if (proc.exitCode !== 0) failures.push(file);
  }
  expect(failures).toEqual([]);
});

test("bundled skill scripts carry no vendor names", () => {
  const pattern = /anthropic|claude|cowork/i;
  const hits = scripts().filter((file) => pattern.test(readFileSync(file, "utf8")));
  expect(hits).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
