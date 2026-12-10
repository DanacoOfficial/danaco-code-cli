// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/browser-test/auth-state.test.ts
// Responsibility:   Implements auth-state.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EMPTY_STATE,
  authFileInfo,
  ensureAuthFile,
  filterStateToLoopback,
  projectSlug,
  savedSessionCheckable,
  stateHasContent,
  storageStateShapeProblem,
  wrongProject,
  writeAuthState,
  writePrivateFile,
} from "../../src/browser-test/auth-state.ts";
import type { StorageState } from "../../src/browser-test/auth-state.ts";

const roots: string[] = [];
function workspace() {
  const root = mkdtempSync(join(tmpdir(), "auth-"));
  roots.push(root);
  chmodSync(root, 0o700);
  const project = join(root, "project");
  mkdirSync(project);
  const dir = join(root, "private");
  mkdirSync(dir, { mode: 0o700 });
  return { root, project, dir, file: join(dir, "storageState.json"), env: { dataRoot: join(root, "data"), home: join(root, "home") } };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const STATE: StorageState = {
  cookies: [
    { name: "sid", value: "a", domain: "localhost", path: "/", expires: -1 },
    { name: "other", value: "b", domain: "example.com", path: "/" },
    { name: "viaurl", value: "c", url: "http://127.0.0.1:3000/app" },
    { name: "port", value: "d", url: "http://localhost:5000/" },
  ],
  origins: [
    { origin: "http://localhost:3000", localStorage: [{ name: "k", value: "v" }] },
    { origin: "http://localhost:5000", localStorage: [] },
    { origin: "https://example.com", localStorage: [] },
  ],
};

test("storageStateShapeProblem accepts a good state and names the first bad part", () => {
  expect(storageStateShapeProblem(STATE)).toBeNull();
  expect(storageStateShapeProblem(null)).toContain("not a Playwright storage state");
  expect(storageStateShapeProblem({ cookies: [] })).toContain("cookies[] and origins[]");
  expect(storageStateShapeProblem({ cookies: [{ name: "a", value: "b" }], origins: [] })).toContain("cookies[0]");
  expect(storageStateShapeProblem({ cookies: [{ name: "a", value: "b", url: "http://x.test", domain: "x.test", path: "/" }], origins: [] })).toContain("cookies[0]");
  expect(storageStateShapeProblem({ cookies: [{ name: "a", value: "b", domain: "x", path: "/", expires: -5 }], origins: [] })).toContain("cookies[0]");
  expect(storageStateShapeProblem({ cookies: [{ name: "a", value: "b", domain: "x", path: "/", sameSite: "Odd" }], origins: [] })).toContain("cookies[0]");
  expect(storageStateShapeProblem({ cookies: [], origins: [{ origin: "ftp://x", localStorage: [] }] })).toContain("origins[0]");
  expect(storageStateShapeProblem({ cookies: [], origins: [{ origin: "http://x.test", localStorage: [{ name: 1, value: "v" }] }] })).toContain("origins[0]");
  expect(storageStateShapeProblem({ cookies: [], origins: [{ origin: "http://x.test", localStorage: [], indexedDB: [{ name: "db" }] }] })).toContain("origins[0]");
});

test("filterStateToLoopback keeps this machine's entries and, with a base URL, only its port", () => {
  const all = filterStateToLoopback(STATE);
  expect(all.kept).toEqual({ cookies: 3, origins: 2 });
  expect(all.dropped).toEqual({ cookies: 1, origins: 1 });
  const viaUrl = all.state.cookies.find((cookie) => cookie.name === "viaurl");
  expect(viaUrl).toMatchObject({ domain: "127.0.0.1", path: "/", secure: false, sameSite: "Lax", httpOnly: false });
  const scoped = filterStateToLoopback(STATE, "http://localhost:3000");
  expect(scoped.kept.origins).toBe(1);
  expect(scoped.otherLoopbackPorts).toEqual(["5000"]);
  expect(filterStateToLoopback(EMPTY_STATE).dropped).toEqual({ cookies: 0, origins: 0 });
});

test("project identity is the resolved path and a foreign project is named", () => {
  const { project } = workspace();
  expect(wrongProject({ project }, project)).toBeNull();
  expect(wrongProject({ project: "/elsewhere" }, project)).toContain("another project folder");
  expect(wrongProject({}, project)).toContain("does not say");
  expect(wrongProject([], project)).toContain("does not say");
  expect(projectSlug(project)).toMatch(/^project-[0-9a-f]{64}$/);
});

test("writePrivateFile writes 0600 in a 0700 folder and refuses symbolic links", () => {
  const { root, dir } = workspace();
  const file = join(dir, "nested", "a.json");
  writePrivateFile(file, "{}\n");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(statSync(join(dir, "nested")).mode & 0o777).toBe(0o700);
  const target = join(root, "target.json");
  writeFileSync(target, "x");
  symlinkSync(target, join(dir, "link.json"));
  expect(() => writePrivateFile(join(dir, "link.json"), "{}")).toThrow("symbolic link");
  symlinkSync(dir, join(root, "dirlink"));
  expect(() => writePrivateFile(join(root, "dirlink", "b.json"), "{}")).toThrow("symbolic link");
  expect(readFileSync(target, "utf8")).toBe("x");
});

test("ensureAuthFile creates an empty state, narrows a mixed one and replaces unreadable ones", () => {
  const w = workspace();
  const options = { projectDir: w.project, env: w.env };
  expect(ensureAuthFile(w.file, options)).toEqual({ usable: true, created: true });
  expect(JSON.parse(readFileSync(w.file, "utf8")).project).toBe(w.project);

  writeAuthState(w.file, STATE, options);
  const narrowed = ensureAuthFile(w.file, { ...options, baseUrl: "http://localhost:3000" });
  expect(narrowed.usable).toBe(true);
  expect(narrowed.repaired).toContain("dropped");
  expect(JSON.parse(readFileSync(w.file, "utf8")).origins).toHaveLength(1);
  expect(ensureAuthFile(w.file, { ...options, baseUrl: "http://localhost:3000" })).toEqual({ usable: true });

  writeFileSync(w.file, "");
  expect(ensureAuthFile(w.file, options).repaired).toBe("empty file initialised");
  writeFileSync(w.file, "not json");
  expect(ensureAuthFile(w.file, options).repaired).toContain("not valid JSON");
});

test("ensureAuthFile leaves a foreign project's file alone and never edits files outside the private folder", () => {
  const w = workspace();
  const options = { projectDir: w.project, env: w.env };
  writeFileSync(w.file, JSON.stringify({ project: "/other", cookies: [], origins: [] }));
  const foreign = ensureAuthFile(w.file, options);
  expect(foreign.usable).toBe(false);
  expect(foreign.reason).toContain("another project folder");
  expect(JSON.parse(readFileSync(w.file, "utf8")).project).toBe("/other");

  writeFileSync(w.file, JSON.stringify({ project: w.project, ...STATE }));
  const outside = ensureAuthFile(w.file, { ...options, privateFolder: false });
  expect(outside.usable).toBe(false);
  expect(outside.reason).toContain("left untouched");
  writeFileSync(w.file, "garbage");
  expect(ensureAuthFile(w.file, { ...options, privateFolder: false }).usable).toBe(false);
  expect(readFileSync(w.file, "utf8")).toBe("garbage");

  chmodSync(w.dir, 0o777);
  expect(ensureAuthFile(w.file, options).reason).toContain("writable by group or other users");
  expect(() => ensureAuthFile(w.file, { ...options, projectDir: "" })).toThrow();
  expect(() => writeAuthState(w.file, EMPTY_STATE, { ...options, projectDir: "" })).toThrow("not given");
});

test("a directory in place of the file and an oversized file are refused", () => {
  const w = workspace();
  const options = { projectDir: w.project, env: w.env };
  mkdirSync(w.file);
  expect(ensureAuthFile(w.file, options).reason).toContain("not a regular file");
  rmSync(w.file, { recursive: true });
  writeFileSync(w.file, Buffer.alloc(16 * 1024 * 1024 + 1, 32));
  expect(ensureAuthFile(w.file, options).reason).toContain("over the 16.0 MiB");
  expect(existsSync(w.file)).toBe(true);
});

test("authFileInfo describes the file without its values", () => {
  const w = workspace();
  const options = { projectDir: w.project, env: w.env };
  expect(authFileInfo(w.file)).toEqual({ present: false });
  expect(savedSessionCheckable(w.file)).toBe(false);
  writeAuthState(w.file, EMPTY_STATE, options);
  expect(authFileInfo(w.file).empty).toBe(true);
  expect(stateHasContent(w.file)).toBe(false);
  expect(savedSessionCheckable(w.file)).toBe(false);
  const past = Math.floor(Date.now() / 1000) - 3600;
  writeAuthState(w.file, { cookies: [{ name: "sid", value: "x", domain: "localhost", path: "/", expires: past }], origins: [] }, options);
  const info = authFileInfo(w.file);
  expect(info).toMatchObject({ present: true, empty: false, cookies: 1, origins: 0, expired: true, mode: "0600" });
  expect(info.earliestCookieExpiry).toBe(new Date(past * 1000).toISOString());
  expect(stateHasContent(w.file)).toBe(true);
  writeFileSync(w.file, "nope");
  expect(authFileInfo(w.file).problem).toBe("not valid JSON");
  writeFileSync(w.file, JSON.stringify({ cookies: 1, origins: [] }));
  expect(authFileInfo(w.file).problem).toContain("not a Playwright storage state");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
