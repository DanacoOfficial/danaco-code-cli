// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Funkcje pomocnicze launchera mają przypadki brzegowe, których nie pokrywają pliki próbne, dlatego
// sprawdzamy je osobno na małych danych.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LaunchError, canonicalText } from "../../src/launcher/json.ts";
import { dumpLaunch, readLaunchFile, readPluginDirectory } from "../../src/launcher/launch-file.ts";
import { composePath, merge } from "../../src/launcher/session.ts";
import {
  callerSettingsArgument,
  filterAllowedTools,
  flagValues,
  mcpAllowed,
  narrowTools,
  newSessionFlags,
} from "../../src/launcher/arguments.ts";
import { context, launch } from "./helpers.ts";

test("the canonical form sorts keys and has no spaces", () => {
  expect(canonicalText({ b: 1, a: [true, null, "ż"] })).toBe('{"a":[true,null,"ż"],"b":1}');
});

test("a dumped launch file starts with the schema version and follows the schema key order", () => {
  const text = dumpLaunch({ profile: "a/b", schema_version: 1 }).toString();
  expect(text).toBe('{\n  "schema_version": 1,\n  "profile": "a/b"\n}\n');
  expect(dumpLaunch(launch()).toString().startsWith('{\n  "schema_version": 1,')).toBe(true);
});

test("reading a launch file refuses non-root files, symbolic links and duplicate keys", () => {
  const directory = mkdtempSync(join(tmpdir(), "launch-file-"));
  const path = join(directory, "launch.json");
  writeFileSync(path, '{"schema_version": 1}');
  expect(readLaunchFile(path, false)).toEqual({ schema_version: 1 });
  expect(() => readLaunchFile(path, true)).toThrow(/must belong to root and have mode 0600/);
  symlinkSync(path, join(directory, "link.json"));
  expect(() => readLaunchFile(join(directory, "link.json"), false)).toThrow(LaunchError);
  writeFileSync(path, '{"a": 1, "a": 2}');
  expect(() => readLaunchFile(path, false)).toThrow(/occurs more than once/);
});

test("the plugin directory must contain regular files only", () => {
  const directory = mkdtempSync(join(tmpdir(), "plugin-"));
  mkdirSync(join(directory, "skills"));
  writeFileSync(join(directory, "skills", "SKILL.md"), "x");
  expect(Object.keys(readPluginDirectory(directory))).toEqual(["skills/SKILL.md"]);
  expect(readPluginDirectory(join(directory, "missing"))).toEqual({});
  symlinkSync(join(directory, "skills", "SKILL.md"), join(directory, "link.md"));
  expect(() => readPluginDirectory(directory)).toThrow(/symbolic link/);
});

test("the session PATH keeps the first occurrence of each directory", () => {
  expect(composePath(context("terminal", { pathEntries: ["/a", "", "/b", "/a"] }))).toBe("/a:/b");
});

test("a deep merge replaces lists and keeps nested keys", () => {
  expect(merge({ a: { b: 1, c: [1] }, d: 1 }, { a: { c: [2] }, e: 2 })).toEqual({
    a: { b: 1, c: [2] },
    d: 1,
    e: 2,
  });
});

test("multi-value flags collect values until the next flag", () => {
  expect(flagValues(["--add-dir", "/a", "/b", "-p"], "--add-dir")).toEqual(["/a", "/b"]);
  expect(flagValues(["--model", "a", "b"], "--model")).toEqual(["a"]);
  expect(flagValues(["--model=x"], "--model")).toEqual(["x"]);
});

test("MCP entries are allowed by a whole server or an exact assignment", () => {
  expect(mcpAllowed("mcp__srv__tool", ["mcp__srv"])).toBe(true);
  expect(mcpAllowed("mcp__srv__tool", ["mcp__srv__tool"])).toBe(true);
  expect(mcpAllowed("mcp__srv", ["mcp__srv__tool"])).toBe(true);
  expect(mcpAllowed("mcp__srv__other", ["mcp__srv__tool"])).toBe(false);
});

test("filtering allowed tools removes the flag when nothing remains", () => {
  const notes: string[] = [];
  expect(filterAllowedTools(["--allowedTools", "mcp__x__y"], [], notes)).toEqual([]);
  expect(notes[0]).toContain("removed 1 MCP entries");
});

test("a new session gets a name unless it is resumed, named or a subcommand", () => {
  expect(newSessionFlags([], "n1")).toEqual(["--session-id=n1", "--name=n1"]);
  expect(newSessionFlags(["--session-id", "s1"], "n1")).toEqual(["--name=s1"]);
  expect(newSessionFlags(["--resume", "x"], "n1")).toEqual([]);
  expect(newSessionFlags(["-n", "mine"], "n1")).toEqual([]);
  expect(newSessionFlags(["doctor"], "n1")).toEqual([]);
  expect(newSessionFlags(["--version"], "n1")).toEqual([]);
});

test("caller settings must be a JSON object, given inline or as a file", () => {
  expect(callerSettingsArgument(["--settings", '{"a":1}', "x"])).toEqual([["x"], { a: 1 }]);
  expect(() => callerSettingsArgument(["--settings", "[1]"])).toThrow(
    /Cannot read|not a JSON object/,
  );
  expect(() => callerSettingsArgument(["--settings", "/missing/file.json"])).toThrow(
    /Cannot read the caller's --settings value/,
  );
});

test("background tools are narrowed to the intersection with the profile tools", () => {
  expect(narrowTools("Read,Bash,Agent", "Bash, Write ,Read")).toBe("Bash,Read");
  expect(narrowTools("Read", "Write")).toBe("");
});
