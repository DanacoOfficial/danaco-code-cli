// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/settings.test.ts
// Responsibility:   Testy odczytu pliku ustawień: rozwijanie grup, kolejność nadpisywania i pierwszeństwo środowiska przed plikiem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  discoverSettingsFiles,
  flattenSettings,
  loadSettingsLayer,
  mergeSettings,
  resolveOperatorSettings,
  resolveSettings,
} from "@danaco-code-cli/config/settings.ts";

test("a nested group expands to the head flag and prefixed member names", () => {
  const flat = flattenSettings({ ENGINE: { MODEL: "h1", MAX_TURNS: 12 } });
  expect(flat.DANACO_CODE_CLI_ENGINE).toBe("1");
  expect(flat.DANACO_CODE_CLI_ENGINE_MODEL).toBe("h1");
  expect(flat.DANACO_CODE_CLI_ENGINE_MAX_TURNS).toBe("12");
});

test("a full DANACO_ key is taken verbatim and a list becomes a comma-joined text", () => {
  const flat = flattenSettings({ DANACO_CODE_CLI_CACHE_SEGMENTS: ["T0", "T1"], AUTH: { REDACT_LOGS: false } });
  expect(flat.DANACO_CODE_CLI_CACHE_SEGMENTS).toBe("T0,T1");
  expect(flat.DANACO_CODE_CLI_AUTH_REDACT_LOGS).toBe("false");
});

test("a lower-case setting name maps to the upper-case variable name", () => {
  const flat = flattenSettings({ language: "pl", permission: { always_allow: "*" } });
  expect(flat.DANACO_CODE_CLI_LANGUAGE).toBe("pl");
  expect(flat.DANACO_CODE_CLI_PERMISSION_ALWAYS_ALLOW).toBe("*");
});

test("discovered paths run from the home file down to the working directory", () => {
  const paths = discoverSettingsFiles("/users/op/project", "/users/op/.danaco");
  expect(paths[0]).toBe("/users/op/.danaco/danaco.settings.json");
  expect(paths.at(-1)).toBe("/users/op/project/.danaco/danaco.settings.json");
});

test("a later settings file overrides an earlier one and invalid content is skipped", () => {
  const files: Record<string, string> = {
    "/a/.danaco/danaco.settings.json": JSON.stringify({ ENGINE: { MODEL: "one" } }),
    "/a/b/.danaco/danaco.settings.json": "not json",
    "/a/b/c/.danaco/danaco.settings.json": JSON.stringify({ ENGINE: { MODEL: "two" } }),
  };
  const layer = loadSettingsLayer(Object.keys(files), (p) => files[p]);
  expect(layer.DANACO_CODE_CLI_ENGINE_MODEL).toBe("two");
});

test("an environment variable wins over the file, an empty one does not mask the file", () => {
  const layer = { DANACO_CODE_CLI_ENGINE_MODEL: "from-file", DANACO_CODE_CLI_ENGINE_MAX_TURNS: "5" };
  const merged = mergeSettings(layer, { DANACO_CODE_CLI_ENGINE_MODEL: "from-env", DANACO_CODE_CLI_ENGINE_MAX_TURNS: "" });
  expect(merged.DANACO_CODE_CLI_ENGINE_MODEL).toBe("from-env");
  expect(merged.DANACO_CODE_CLI_ENGINE_MAX_TURNS).toBe("5");
});

test("resolveSettings joins file discovery, parsing and environment merge", () => {
  const files: Record<string, string> = {
    "/proj/.danaco/danaco.settings.json": JSON.stringify({ ENGINE: { MODEL: "file-model", MAX_TURNS: 9 } }),
  };
  const merged = resolveSettings({ DANACO_CODE_CLI_ENGINE_MODEL: "env-model" }, (p) => files[p], "/proj");
  expect(merged.DANACO_CODE_CLI_ENGINE_MODEL).toBe("env-model");
  expect(merged.DANACO_CODE_CLI_ENGINE_MAX_TURNS).toBe("9");
});

test("resolveOperatorSettings reads the environment and the home file and never a project file", () => {
  const files: Record<string, string> = {
    "/users/u/.danaco/danaco.settings.json": JSON.stringify({ PERMISSION: { ALWAYS_ALLOW: "Read" }, DANACO_CODE_CLI_ENGINE_MODEL: "home-model" }),
    "/users/u/proj/.danaco/danaco.settings.json": JSON.stringify({ PERMISSION: { ALWAYS_ALLOW: "*", BYPASS_AVAILABLE: true } }),
    "/home/.danaco/danaco.settings.json": JSON.stringify({ DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT: "bypassPermissions" }),
  };
  const read = (path: string): string | undefined => files[path];
  const operator = resolveOperatorSettings({ DANACO_CODE_CLI_ENGINE_MODEL: "env-model" }, read, "/users/u/.danaco");
  expect(operator.DANACO_CODE_CLI_PERMISSION_ALWAYS_ALLOW).toBe("Read");
  expect(operator.DANACO_CODE_CLI_PERMISSION_BYPASS_AVAILABLE).toBeUndefined();
  expect(operator.DANACO_CODE_CLI_PERMISSION_MODE_DEFAULT).toBeUndefined();
  expect(operator.DANACO_CODE_CLI_ENGINE_MODEL).toBe("env-model");
  expect(resolveSettings({}, read, "/users/u/proj", "/users/u/.danaco").DANACO_CODE_CLI_PERMISSION_ALWAYS_ALLOW).toBe("*");
  expect(resolveOperatorSettings({ DANACO_CODE_CLI_ENGINE_MODEL: "work" }, read)).toEqual({ DANACO_CODE_CLI_ENGINE_MODEL: "work" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
