// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/browser-test/tools.test.ts
// Responsibility:   Implements tools.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ToolsRefusal,
  browserProblem,
  browserSelection,
  cacheDir,
  dirNotPrivateProblem,
  installTools,
  makeLaunchDir,
  registryProblem,
  tightenToolsDir,
  toolsDir,
  toolsManifest,
  toolsProblem,
} from "../../src/browser-test/tools.ts";
import type { NpmRunner, ToolsEnvironment } from "../../src/browser-test/tools.ts";

const roots: string[] = [];
function environment(extra: Partial<ToolsEnvironment> = {}): ToolsEnvironment {
  const root = mkdtempSync(join(tmpdir(), "tools-"));
  roots.push(root);
  chmodSync(root, 0o700);
  return { dataRoot: join(root, "data"), home: join(root, "home"), ...extra };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Udaje `npm ci`: zapisuje serwer w node_modules, a argumenty odkłada do listy. */
function fakeNpm(calls: string[][], status = 0): NpmRunner {
  return (args, cwd) => {
    calls.push([...args]);
    if (status === 0) {
      const cli = join(cwd, "node_modules", "@playwright", "mcp", "cli.js");
      mkdirSync(join(cli, ".."), { recursive: true });
      writeFileSync(cli, "// cli\n");
    }
    return { status, stdout: "ok", stderr: "" };
  };
}

test("a pinned install writes the manifest and lock, runs npm ci without scripts and adds stand-in packages", () => {
  const env = environment();
  const calls: string[][] = [];
  const result = installTools(env, { npm: fakeNpm(calls) });
  expect(result.ok).toBe(true);
  expect(result.mode).toBe("pinned");
  expect(calls).toEqual([["ci", "--no-audit", "--no-fund", "--ignore-scripts"]]);
  const manifest = JSON.parse(readFileSync(join(toolsDir(env), "package.json"), "utf8"));
  expect(manifest.dependencies).toEqual({ "@playwright/mcp": "0.0.79" });
  expect(manifest.overrides).toEqual({ playwright: "1.62.1", "playwright-core": "1.62.1" });
  expect(JSON.parse(readFileSync(join(toolsDir(env), "package-lock.json"), "utf8")).name).toBe("danaco-test-tools");
  expect(existsSync(join(toolsDir(env), "node_modules", "fsevents", "index.js"))).toBe(true);
  expect(toolsManifest().name).toBe("danaco-test-tools");
});

test("an install without checksums needs an https registry and passes it to npm", () => {
  const env = environment();
  expect(installTools(env, { noLock: true, npm: fakeNpm([]) }).ok).toBe(false);
  expect(installTools(env, { noLock: true, registry: "http://registry.example", npm: fakeNpm([]) }).remedy).toContain("https");
  const calls: string[][] = [];
  const result = installTools(env, { noLock: true, registry: "https://registry.example/", npm: fakeNpm(calls) });
  expect(result.ok).toBe(true);
  expect(result.mode).toBe("no checksums");
  expect(calls[0]).toContain("--registry=https://registry.example/");
  expect(calls[0]).toContain("--workspaces=false");
  expect(existsSync(join(toolsDir(env), "package-lock.json"))).toBe(false);
});

test("a folder that is not a tools folder is not touched, and a failed npm run returns its log", () => {
  const env = environment();
  mkdirSync(toolsDir(env), { recursive: true });
  writeFileSync(join(toolsDir(env), "keep.txt"), "mine");
  const refused = installTools(env, { npm: fakeNpm([]) });
  expect(refused.ok).toBe(false);
  expect(readFileSync(join(toolsDir(env), "keep.txt"), "utf8")).toBe("mine");
  const other = environment();
  const failed = installTools(other, { npm: (() => ({ status: 1, stdout: "", stderr: "ETARGET" })) as NpmRunner });
  expect(failed.ok).toBe(false);
  expect(failed.log).toContain("ETARGET");
});

test("registryProblem rejects credentials and shell characters", () => {
  expect(registryProblem("https://registry.example/")).toBeNull();
  expect(registryProblem("https://user:pw@registry.example/")).toContain("credentials");
  expect(registryProblem("https://registry.example/a&b")).toContain("characters");
  expect(registryProblem("nonsense")).toContain("valid URL");
});

test("tightenToolsDir removes group and other write bits in a tools folder only", () => {
  const env = environment();
  installTools(env, { npm: fakeNpm([]) });
  const dir = toolsDir(env);
  chmodSync(join(dir, "node_modules"), 0o777);
  chmodSync(join(dir, "package.json"), 0o666);
  expect(toolsProblem(env)).not.toBeNull();
  expect(tightenToolsDir(dir)).toBeGreaterThan(0);
  expect(statSync(join(dir, "node_modules")).mode & 0o022).toBe(0);
  expect(toolsProblem(env)).toBeNull();
  const foreign = join(environment().dataRoot, "x");
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, "package.json"), JSON.stringify({ name: "other" }));
  chmodSync(foreign, 0o777);
  expect(tightenToolsDir(foreign)).toBe(0);
});

test("dirNotPrivateProblem names a directory writable by others", () => {
  const env = environment();
  mkdirSync(env.dataRoot, { recursive: true });
  chmodSync(env.dataRoot, 0o755);
  expect(dirNotPrivateProblem(env.dataRoot, env)).toBeNull();
  chmodSync(env.dataRoot, 0o775);
  expect(dirNotPrivateProblem(env.dataRoot, env)).toContain("writable by group or other users");
  expect(dirNotPrivateProblem(env.dataRoot, { ...env, platform: "win32" })).toBeNull();
});

test("launch directories are private, and stale ones of dead processes are removed", () => {
  const env = environment({ now: () => Date.now(), isAlive: (pid) => pid !== 4242 });
  const first = makeLaunchDir(env);
  expect(statSync(first.dir).mode & 0o777).toBe(0o700);
  expect(existsSync(join(first.dir, "out"))).toBe(true);
  const root = join(env.dataRoot, "launch");
  const dead = join(root, "4242-0123456789abcdef");
  const live = join(root, "4243-0123456789abcdef");
  const recent = join(root, "4242-fedcba9876543210");
  const foreign = join(root, "not-a-launch-dir");
  for (const path of [dead, live, recent, foreign]) mkdirSync(path);
  const old = new Date(Date.now() - 20 * 60 * 1000);
  for (const path of [dead, live]) utimesSync(path, old, old);
  const second = makeLaunchDir(env);
  expect(existsSync(dead)).toBe(false);
  expect(existsSync(live)).toBe(true);
  expect(existsSync(recent)).toBe(true);
  expect(existsSync(foreign)).toBe(true);
  first.dispose();
  second.dispose();
  expect(existsSync(first.dir)).toBe(false);
});

test("a launch directory untouched for more than seven days is removed even when its process lives", () => {
  const env = environment({ isAlive: () => true });
  mkdirSync(join(env.dataRoot, "launch"), { recursive: true });
  const ancient = join(env.dataRoot, "launch", "1-0123456789abcdef");
  mkdirSync(ancient);
  const date = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  utimesSync(ancient, date, date);
  makeLaunchDir(env).dispose();
  expect(existsSync(ancient)).toBe(false);
});

test("the cache directory leaves the project and refuses a HOME that points into it", () => {
  const env = environment({ insideProject: (path) => path.startsWith("/project") });
  expect(cacheDir({ XDG_CACHE_HOME: "/project/cache" }, env)).toBe(join(env.home, ".cache", "danaco-test"));
  expect(cacheDir({ XDG_CACHE_HOME: "/elsewhere" }, env)).toBe("/elsewhere/danaco-test");
  const inside = environment({ home: "/home/real", insideProject: () => true });
  expect(() => cacheDir({ HOME: "/project/fake" }, inside)).toThrow(ToolsRefusal);
});

test("only chromium-family browsers are accepted and an executable inside the project is ignored", () => {
  const picked = browserSelection({}, undefined);
  expect(picked.browser).toBe("chromium");
  expect(picked.usesRegistry).toBe(true);
  expect(browserProblem(picked)).toBeNull();
  expect(browserSelection({ DANACO_TEST_BROWSER: "chrome" }, undefined).usesRegistry).toBe(false);
  const firefox = browserSelection({ DANACO_TEST_BROWSER: "firefox" }, undefined);
  expect(browserProblem(firefox)).toContain('"firefox"');
  expect(browserProblem(browserSelection({}, { browser: "webkit" }))).toContain("webkit");
  expect(browserSelection({ DANACO_TEST_BROWSER_EXECUTABLE: "/project/bin/chrome" }, undefined, { insideProject: () => true }).exe).toBeNull();
  const exe = browserSelection({ DANACO_TEST_BROWSER_EXECUTABLE: "/opt/chrome" }, undefined, { insideProject: () => false });
  expect(exe.exe).toBe("/opt/chrome");
  expect(exe.browser).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
