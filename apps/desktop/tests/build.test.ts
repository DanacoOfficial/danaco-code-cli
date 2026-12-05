// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/tests/build.test.ts
// Responsibility:   Test budowy aplikacji desktop: wszystkie wejścia są pakowane do katalogu tymczasowego, proces główny jest modułem ESM, preload jest modułem CJS, a strona odwołuje się do zbudowanych plików.
// Dependencies:     bun:test, node:fs, node:os, node:path; narzędzie tools/build/build-desktop.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { buildDesktop } from "../../../tools/build/build-desktop.ts";

let output = "";

beforeEach(() => {
  output = mkdtempSync(join(tmpdir(), "danaco-desktop-build-"));
});

afterEach(() => {
  rmSync(output, { recursive: true, force: true });
});

test("the build creates the five files of the application in the output directory", async () => {
  const result = await buildDesktop(join(output, "dist"));
  expect(result.files.map((file) => basename(file)).sort()).toEqual(["index.html", "main.js", "preload.cjs", "renderer.css", "renderer.js"]);
  for (const file of result.files) expect(existsSync(file)).toBe(true);
});

test("the main process is an ES module that keeps electron external and reads the contract from the protocol package", async () => {
  const result = await buildDesktop(join(output, "dist"));
  const main = readFileSync(join(result.outputDirectory, "main.js"), "utf8");
  expect(main).toContain('from "electron"');
  expect(main).toContain("engine:status");
  expect(main).toContain("initialize_request");
  expect(main).not.toContain("module.exports");
});

test("the preload script is a CommonJS module that exposes only the engine status", async () => {
  const result = await buildDesktop(join(output, "dist"));
  const preload = readFileSync(join(result.outputDirectory, "preload.cjs"), "utf8");
  expect(preload).toContain('require("electron")');
  expect(preload).toContain("danacoDesktop");
  expect(preload).toContain("engineStatus");
});

test("the page script is a browser bundle without node modules and the page refers to the built files", async () => {
  const result = await buildDesktop(join(output, "dist"));
  const renderer = readFileSync(join(result.outputDirectory, "renderer.js"), "utf8");
  expect(renderer).not.toContain("node:");
  expect(renderer).toContain("desktop-status");
  const page = readFileSync(join(result.outputDirectory, "index.html"), "utf8");
  expect(page).toContain('src="renderer.js"');
  expect(page).toContain('href="renderer.css"');
  expect(page).toContain("Content-Security-Policy");
});

test("building into an existing directory overwrites the previous build", async () => {
  const first = await buildDesktop(join(output, "dist"));
  const second = await buildDesktop(first.outputDirectory);
  expect(second.files).toEqual(first.files);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
