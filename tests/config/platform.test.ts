// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy resolvera katalogów per-OS: symulacja platformy i środowiska, fallbacki XDG, katalog domowy
// i nadpisania korzeni zmiennymi DANACO_*.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { resolvePlatformPaths, configHome, cacheHome } from "../../src/config/platform.ts";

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
  const value = configHome({ platform: "linux", homeDir: HOME, env: { DANACO_CONFIG_ROOT: "/srv/cfg" } });
  expect(value).toBe("/srv/cfg");
});

test("product directory is configurable", () => {
  const value = cacheHome({ platform: "linux", homeDir: HOME, env: { XDG_CACHE_HOME: "/c", DANACO_PRODUCT_DIRECTORY: "danaco-code-dev" } });
  expect(value).toBe("/c/danaco-code-dev");
});

test("home comes from env when not injected", () => {
  const paths = resolvePlatformPaths({ platform: "linux", env: { HOME: "/envhome" } });
  expect(paths.configHome).toBe("/envhome/.config/danaco-code");
});
