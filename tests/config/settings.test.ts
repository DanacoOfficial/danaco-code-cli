// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy odczytu pliku ustawień: rozwijanie grup, kolejność nadpisywania i pierwszeństwo
// środowiska przed plikiem.

import { expect, test } from "bun:test";
import {
  discoverSettingsFiles,
  flattenSettings,
  loadSettingsLayer,
  mergeSettings,
  resolveOperatorSettings,
  resolveSettings,
} from "../../src/config/settings.ts";

test("a nested group expands to the head flag and prefixed member names", () => {
  const flat = flattenSettings({ ENGINE: { MODEL: "h1", MAX_TURNS: 12 } });
  expect(flat.DANACO_CODE_CLI_ENGINE).toBe("1");
  expect(flat.DANACO_ENGINE_MODEL).toBe("h1");
  expect(flat.DANACO_ENGINE_MAX_TURNS).toBe("12");
});

test("a full DANACO_ key is taken verbatim and a list becomes a comma-joined text", () => {
  const flat = flattenSettings({ DANACO_CACHE_SEGMENTS: ["T0", "T1"], AUTH: { REDACT_LOGS: false } });
  expect(flat.DANACO_CACHE_SEGMENTS).toBe("T0,T1");
  expect(flat.DANACO_AUTH_REDACT_LOGS).toBe("false");
});

test("discovered paths run from the home file down to the working directory", () => {
  const paths = discoverSettingsFiles("/home/op/project", "/home/op/.danaco");
  expect(paths[0]).toBe("/home/op/.danaco/danaco.settings.json");
  expect(paths.at(-1)).toBe("/home/op/project/.danaco/danaco.settings.json");
});

test("a later settings file overrides an earlier one and invalid content is skipped", () => {
  const files: Record<string, string> = {
    "/a/.danaco/danaco.settings.json": JSON.stringify({ ENGINE: { MODEL: "one" } }),
    "/a/b/.danaco/danaco.settings.json": "not json",
    "/a/b/c/.danaco/danaco.settings.json": JSON.stringify({ ENGINE: { MODEL: "two" } }),
  };
  const layer = loadSettingsLayer(Object.keys(files), (p) => files[p]);
  expect(layer.DANACO_ENGINE_MODEL).toBe("two");
});

test("an environment variable wins over the file, an empty one does not mask the file", () => {
  const layer = { DANACO_ENGINE_MODEL: "from-file", DANACO_ENGINE_MAX_TURNS: "5" };
  const merged = mergeSettings(layer, { DANACO_ENGINE_MODEL: "from-env", DANACO_ENGINE_MAX_TURNS: "" });
  expect(merged.DANACO_ENGINE_MODEL).toBe("from-env");
  expect(merged.DANACO_ENGINE_MAX_TURNS).toBe("5");
});

test("resolveSettings joins file discovery, parsing and environment merge", () => {
  const files: Record<string, string> = {
    "/proj/.danaco/danaco.settings.json": JSON.stringify({ ENGINE: { MODEL: "file-model", MAX_TURNS: 9 } }),
  };
  const merged = resolveSettings({ DANACO_ENGINE_MODEL: "env-model" }, (p) => files[p], "/proj");
  expect(merged.DANACO_ENGINE_MODEL).toBe("env-model");
  expect(merged.DANACO_ENGINE_MAX_TURNS).toBe("9");
});

test("resolveOperatorSettings reads the environment and the home file and never a project file", () => {
  const files: Record<string, string> = {
    "/home/u/.danaco/danaco.settings.json": JSON.stringify({ PERMISSION: { ALWAYS_ALLOW: "Read" }, DANACO_ENGINE_MODEL: "home-model" }),
    "/home/u/proj/.danaco/danaco.settings.json": JSON.stringify({ PERMISSION: { ALWAYS_ALLOW: "*", BYPASS_AVAILABLE: true } }),
    "/home/.danaco/danaco.settings.json": JSON.stringify({ DANACO_PERMISSION_MODE_DEFAULT: "bypassPermissions" }),
  };
  const read = (path: string): string | undefined => files[path];
  const operator = resolveOperatorSettings({ DANACO_ENGINE_MODEL: "env-model" }, read, "/home/u/.danaco");
  expect(operator.DANACO_PERMISSION_ALWAYS_ALLOW).toBe("Read");
  expect(operator.DANACO_PERMISSION_BYPASS_AVAILABLE).toBeUndefined();
  expect(operator.DANACO_PERMISSION_MODE_DEFAULT).toBeUndefined();
  expect(operator.DANACO_ENGINE_MODEL).toBe("env-model");
  expect(resolveSettings({}, read, "/home/u/proj", "/home/u/.danaco").DANACO_PERMISSION_ALWAYS_ALLOW).toBe("*");
  expect(resolveOperatorSettings({ DANACO_ENGINE_MODEL: "work" }, read)).toEqual({ DANACO_ENGINE_MODEL: "work" });
});
