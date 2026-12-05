// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/platform.test.ts
// Responsibility:   Testy resolvera katalogów per-OS: symulacja platformy i środowiska, fallbacki XDG, katalog domowy i nadpisania korzeni zmiennymi DANACO_*.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { join } from "node:path";
import { resolvePlatformPaths, configHome, cacheHome } from "@danaco-code-cli/config/platform.ts";

const HOME = "/home/tester";

test("linux respects XDG variables", () => {
  const paths = resolvePlatformPaths({
    platform: "linux",
    homeDir: HOME,
    env: { XDG_CONFIG_HOME: "/xdg/config", XDG_DATA_HOME: "/xdg/data", XDG_CACHE_HOME: "/xdg/cache", XDG_STATE_HOME: "/xdg/state" },
  });
  expect(paths.configHome).toBe("/xdg/config/danaco-code");
  expect(paths.dataHome).toBe("/xdg/data/danaco-code");
  expect(paths.cacheHome).toBe("/xdg/cache/danaco-code");
  expect(paths.stateHome).toBe("/xdg/state/danaco-code");
});

test("linux falls back to home directories without XDG", () => {
  const paths = resolvePlatformPaths({ platform: "linux", homeDir: HOME, env: {} });
  expect(paths.configHome).toBe(join(HOME, ".config", "danaco-code"));
  expect(paths.dataHome).toBe(join(HOME, ".local", "share", "danaco-code"));
  expect(paths.cacheHome).toBe(join(HOME, ".cache", "danaco-code"));
  expect(paths.stateHome).toBe(join(HOME, ".local", "state", "danaco-code"));
});

test("windows splits APPDATA and LOCALAPPDATA", () => {
  const paths = resolvePlatformPaths({
    platform: "win32",
    homeDir: "C:/Users/T",
    env: { APPDATA: "C:/Users/T/AppData/Roaming", LOCALAPPDATA: "C:/Users/T/AppData/Local" },
  });
  expect(paths.configHome).toBe(join("C:/Users/T/AppData/Roaming", "danaco-code"));
  expect(paths.dataHome).toBe(join("C:/Users/T/AppData/Roaming", "danaco-code"));
  expect(paths.cacheHome).toBe(join("C:/Users/T/AppData/Local", "danaco-code"));
  expect(paths.stateHome).toBe(join("C:/Users/T/AppData/Local", "danaco-code"));
});

test("windows derives AppData from home when variables are absent", () => {
  const paths = resolvePlatformPaths({ platform: "win32", homeDir: "C:/Users/T", env: {} });
  expect(paths.configHome).toBe(join("C:/Users/T", "AppData", "Roaming", "danaco-code"));
  expect(paths.cacheHome).toBe(join("C:/Users/T", "AppData", "Local", "danaco-code"));
});

test("macos uses Library Application Support and Caches", () => {
  const paths = resolvePlatformPaths({ platform: "darwin", homeDir: HOME, env: {} });
  expect(paths.configHome).toBe(join(HOME, "Library", "Application Support", "danaco-code"));
  expect(paths.dataHome).toBe(join(HOME, "Library", "Application Support", "danaco-code"));
  expect(paths.cacheHome).toBe(join(HOME, "Library", "Caches", "danaco-code"));
  expect(paths.stateHome).toBe(join(HOME, "Library", "Application Support", "danaco-code"));
});

test("explicit root override is used verbatim without product subdirectory", () => {
  const value = configHome({ platform: "linux", homeDir: HOME, env: { DANACO_CONFIG_ROOT: "/work/cfg" } });
  expect(value).toBe("/work/cfg");
});

test("product directory is configurable", () => {
  const value = cacheHome({ platform: "linux", homeDir: HOME, env: { XDG_CACHE_HOME: "/c", DANACO_CODE_CLI_PRODUCT_DIRECTORY: "danaco-code-dev" } });
  expect(value).toBe("/c/danaco-code-dev");
});

test("home comes from env when not injected", () => {
  const paths = resolvePlatformPaths({ platform: "linux", env: { HOME: "/envhome" } });
  expect(paths.configHome).toBe("/envhome/.config/danaco-code");
});

test("the configuration directory override moves the whole product tree under one directory", () => {
  const env = { DANACO_CODE_CLI_CODE_CONFIG_DIR: "/dane/uzytkownika/danaco" };
  const paths = resolvePlatformPaths({ platform: "linux", env, homeDir: "/home/jan" });
  expect(paths).toEqual({
    configHome: "/dane/uzytkownika/danaco",
    dataHome: join("/dane/uzytkownika/danaco", "data"),
    cacheHome: join("/dane/uzytkownika/danaco", "cache"),
    stateHome: join("/dane/uzytkownika/danaco", "state"),
  });
  expect(resolvePlatformPaths({ platform: "win32", env, homeDir: "C:\\Users\\jan" }).configHome).toBe("/dane/uzytkownika/danaco");
});

test("an explicit root takes precedence over the configuration directory override", () => {
  const env = { DANACO_CODE_CLI_CODE_CONFIG_DIR: "/dane/danaco", DANACO_CONFIG_ROOT: "/jawny/konfig", DANACO_CODE_CLI_CACHE_ROOT: "/jawny/cache" };
  const paths = resolvePlatformPaths({ platform: "linux", env, homeDir: "/home/jan" });
  expect(paths.configHome).toBe("/jawny/konfig");
  expect(paths.cacheHome).toBe("/jawny/cache");
  expect(paths.dataHome).toBe(join("/dane/danaco", "data"));
});

test("without any variable the directories stay inside the user directories of the platform", () => {
  const paths = resolvePlatformPaths({ platform: "linux", env: {}, homeDir: "/home/jan" });
  expect(paths.configHome).toBe(join("/home/jan", ".config", "danaco-code"));
  expect(Object.values(paths).every((path) => path.startsWith("/home/jan/"))).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
