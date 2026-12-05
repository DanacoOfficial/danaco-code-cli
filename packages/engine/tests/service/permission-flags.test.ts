// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/permission-flags.test.ts
// Responsibility:   Testy flag uprawnień wiersza poleceń: tryb z aliasem, katalogi robocze, reguły narzędzi i ustawienia oraz ich przekazanie do sektora uprawnień.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { checkStreamOptions, parseCliArguments, permissionFlags } from "@danaco-code-cli/engine/service/cli-args.ts";

const STAR = "*";

test("repeatable permission flags take one value per occurrence and never swallow the prompt", () => {
  const options = parseCliArguments(["-p", "--add-dir", "/data", "--add-dir=/more", "--add-dir", "--verbose", "hello world"]);
  expect(options.addDirs).toEqual(["/data", "/more"]);
  expect(options.prompt).toBe("hello world");
  expect(options.verbose).toBe(true);
});

test("tool rule lists are split on commas and spaces outside parentheses", () => {
  const allow = `Bash(git ${STAR}),Edit(docs/${STAR}${STAR}) Read`;
  const options = parseCliArguments(["--allowedTools", allow, "--allowed-tools=WebFetch(domain:example.com)", "--disallowedTools=Bash(rm -rf *), Write", "--disallowed-tools", "mcp__files"]);
  expect(options.allowedTools).toEqual([`Bash(git ${STAR})`, `Edit(docs/${STAR}${STAR})`, "Read", "WebFetch(domain:example.com)"]);
  expect(options.disallowedTools).toEqual(["Bash(rm -rf *)", "Write", "mcp__files"]);
  expect(parseCliArguments(["--allowedTools="]).allowedTools).toEqual([]);
  expect(parseCliArguments(["--allowedTools", "Bash(echo ) x)"]).allowedTools).toEqual(["Bash(echo )", "x)"]);
});

test("the settings flags are read in both forms", () => {
  const options = parseCliArguments(["--settings", "/s.json", "--managed-settings={\"permissions\":{}}"]);
  expect(options.settings).toBe("/s.json");
  expect(options.managedSettings).toBe('{"permissions":{}}');
});

test("the permission mode accepts the manual alias and still refuses unknown modes", () => {
  const manual = checkStreamOptions(parseCliArguments(["--permission-mode", "manual"]));
  expect(manual.ok && manual.settings.permissionMode).toBe("default");
  const auto = checkStreamOptions(parseCliArguments(["--permission-mode=auto"]));
  expect(auto.ok && auto.settings.permissionMode).toBe("auto");
  const wild = checkStreamOptions(parseCliArguments(["--permission-mode", "bubble"]));
  expect(wild.ok ? "" : wild.error).toContain("argument 'bubble' is invalid");
});

test("permissionFlags hands the flags to the permission sector and omits what was not given", () => {
  expect(permissionFlags(parseCliArguments([]))).toEqual({ cli: {}, addDirectories: [] });
  const argv = ["--permission-mode", "plan", "--allowedTools", "Read", "--disallowedTools", "Bash(rm *)", "--add-dir", "/data", "--settings", "/s.json", "--managed-settings", "/m.json"];
  expect(permissionFlags(parseCliArguments(argv))).toEqual({
    cli: { mode: "plan", allow: ["Read"], deny: ["Bash(rm *)"] },
    addDirectories: ["/data"],
    settingsFlag: "/s.json",
    managedSettingsFlag: "/m.json",
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
