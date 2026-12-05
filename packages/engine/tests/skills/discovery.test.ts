// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/discovery.test.ts
// Responsibility:   Moduł discovery.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { discoverSkillDirectories, expandHome, skillDirectoriesFromEnv } from "@danaco-code-cli/engine/skills/discovery.ts";

test("expandHome rewrites a leading tilde only", () => {
  expect(expandHome("~", "/home/me")).toBe("/home/me");
  expect(expandHome("~/a/b", "/home/me")).toBe("/users/me/a/b");
  expect(expandHome("/abs", "/home/me")).toBe("/abs");
  expect(expandHome("rel", "/home/me")).toBe("rel");
});

test("directories follow the precedence order and duplicates are dropped", () => {
  const dirs = discoverSkillDirectories({
    cwd: "/proj",
    projectDirName: ".danaco/skills",
    userDir: "~/.danaco/skills",
    extraDirs: ["~/x", "/abs"],
    home: "/home/me",
    pluginSource: { skillDirectories: () => ["/proj/.danaco/skills", "/plug"] },
  });
  expect(dirs).toEqual(["/proj/.danaco/skills", "/users/me/.danaco/skills", "/users/me/x", "/abs", "/plug"]);
});

test("without a plugin source and extra directories only the project and user tiers appear", () => {
  const dirs = discoverSkillDirectories({
    cwd: "/proj",
    projectDirName: ".danaco/skills",
    userDir: "/u/skills",
    extraDirs: [],
    home: "/home/me",
  });
  expect(dirs).toEqual(["/proj/.danaco/skills", "/u/skills"]);
});

test("the env builder reads the SKILLS group and appends plugin directories", () => {
  const env = {
    DANACO_CODE_CLI_SKILLS_USER_DIR: "/users/u/.danaco/skills",
    DANACO_CODE_CLI_SKILLS_PROJECT_DIR_NAME: ".danaco/skills",
    DANACO_CODE_CLI_SKILLS_DIRS: "/extra1,/extra2",
  };
  expect(skillDirectoriesFromEnv("/proj", env)).toEqual(["/proj/.danaco/skills", "/users/u/.danaco/skills", "/extra1", "/extra2"]);
  expect(skillDirectoriesFromEnv("/proj", env, { skillDirectories: () => ["/plug"] })).toContain("/plug");
});

test("defaults keep the project tier pointing at the Danaco skills directory", () => {
  const dirs = skillDirectoriesFromEnv("/proj", {});
  expect(dirs[0]).toBe("/proj/.danaco/skills");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
