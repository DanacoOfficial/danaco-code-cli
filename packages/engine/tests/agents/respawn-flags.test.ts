// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/respawn-flags.test.ts
// Responsibility:   Testy flag ponownego uruchomienia: zapis flagi z wartością, ustawianie, usuwanie i dopisywanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  appendRespawnFlag,
  flagArgs,
  setRespawnFlag,
  withoutFlags,
} from "@danaco-code-cli/engine/agents/respawn-flags.ts";

test("flagArgs returns nothing for an empty value and two arguments for a safe value", () => {
  expect(flagArgs("--model", null)).toEqual([]);
  expect(flagArgs("--model", "")).toEqual([]);
  expect(flagArgs("--model", "o1")).toEqual(["--model", "o1"]);
});

test("flagArgs joins the value with an equals sign when it starts with a dash or is a URL", () => {
  expect(flagArgs("--name", "-x")).toEqual(["--name=-x"]);
  expect(flagArgs("--url", "https://example.test")).toEqual(["--url=https://example.test"]);
});

test("withoutFlags removes an inline flag and a flag together with its following value", () => {
  const flags = ["--verbose", "--model", "o1", "--effort=high", "--keep"];
  expect(withoutFlags(flags, ["--model", "--effort"])).toEqual(["--verbose", "--keep"]);
});

test("setRespawnFlag replaces the flag and its aliases and appends the new value", () => {
  const flags = ["-m", "s1", "--keep", "--model=h1"];
  expect(setRespawnFlag(flags, "--model", ["-m"], "o1")).toEqual(["--keep", "--model", "o1"]);
});

test("setRespawnFlag only removes the flag when the value is null", () => {
  expect(setRespawnFlag(["--model", "o1", "--keep"], "--model", [], null)).toEqual(["--keep"]);
});

test("setRespawnFlag returns undefined when the flags would not change", () => {
  expect(setRespawnFlag(["--model", "o1"], "--model", [], "o1")).toBeUndefined();
  expect(setRespawnFlag(["--keep"], "--model", [], null)).toBeUndefined();
});

test("appendRespawnFlag appends a new flag and skips a sequence that is already present", () => {
  const appended = appendRespawnFlag(["--keep"], "--add-dir", "/x");
  expect(appended).toEqual(["--keep", "--add-dir", "/x"]);
  expect(appendRespawnFlag(["--add-dir", "/x", "--keep"], "--add-dir", "/x")).toBeUndefined();
});

test("appendRespawnFlag returns undefined when there is no value to append", () => {
  expect(appendRespawnFlag(["--keep"], "--add-dir", null)).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
