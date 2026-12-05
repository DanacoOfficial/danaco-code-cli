// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/registry.test.ts
// Responsibility:   Testy rejestru zmiennych środowiska: kompletność, rozstrzyganie wartości, walidacja i inspekcja.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  REGISTRY_ENTRIES,
  entriesByTab,
  findEntry,
  inspectRegistry,
  registryNames,
  resolveVariable,
  unknownVariables,
} from "@danaco-code-cli/config/index.ts";

test("the registry carries every variable of the product exactly once", () => {
  expect(REGISTRY_ENTRIES.length).toBe(909);
  expect(new Set(registryNames()).size).toBe(909);
  expect(registryNames()).toEqual([...registryNames()].sort());
});

test("an entry is found by its name and an unknown name yields nothing", () => {
  expect(findEntry("DANACO_APP_COPY_PASSES")?.kind).toBe("number");
  expect(findEntry("DANACO_DOES_NOT_EXIST")).toBeUndefined();
  expect(resolveVariable("DANACO_DOES_NOT_EXIST", {})).toBeUndefined();
});

test("a variable missing from the environment resolves to its default", () => {
  const resolved = resolveVariable("DANACO_APP_COPY_PASSES", {});
  expect(resolved?.value).toBe(5);
  expect(resolved?.provenance).toBe("default");
  expect(resolved?.valid).toBe(true);
  expect(resolveVariable("DANACO_APP_COPY_PASSES", { DANACO_APP_COPY_PASSES: "" })?.provenance).toBe("default");
});

test("a number inside the range is taken from the environment", () => {
  const resolved = resolveVariable("DANACO_APP_COPY_PASSES", { DANACO_APP_COPY_PASSES: "48" });
  expect(resolved?.value).toBe(48);
  expect(resolved?.provenance).toBe("environment");
});

test("a number outside the range or a non-number falls back to the default with a problem", () => {
  const high = resolveVariable("DANACO_APP_COPY_PASSES", { DANACO_APP_COPY_PASSES: "500" });
  expect(high?.valid).toBe(false);
  expect(high?.value).toBe(5);
  expect(high?.problem).toBe("The value is above the maximum of 50.");
  const low = resolveVariable("DANACO_APP_COPY_PASSES", { DANACO_APP_COPY_PASSES: "0" });
  expect(low?.problem).toBe("The value is below the minimum of 1.");
  const text = resolveVariable("DANACO_APP_COPY_PASSES", { DANACO_APP_COPY_PASSES: "abc" });
  expect(text?.problem).toBe("The value is not a number.");
  const blank = resolveVariable("DANACO_APP_COPY_PASSES", { DANACO_APP_COPY_PASSES: "  " });
  expect(blank?.problem).toBe("The value is not a number.");
});

test("a text variable with allowed values rejects any other value", () => {
  const accepted = resolveVariable("DANACO_CODE_CLI_CACHE_POLICY", { DANACO_CODE_CLI_CACHE_POLICY: "aggressive" });
  expect(accepted?.value).toBe("aggressive");
  const rejected = resolveVariable("DANACO_CODE_CLI_CACHE_POLICY", { DANACO_CODE_CLI_CACHE_POLICY: "other" });
  expect(rejected?.valid).toBe(false);
  expect(rejected?.problem).toBe("The value is not one of: economical, balanced, aggressive.");
});

test("switches and lists are parsed according to their kind", () => {
  const flag = REGISTRY_ENTRIES.find((entry) => entry.kind === "boolean");
  const list = REGISTRY_ENTRIES.find(
    (entry) => entry.kind === "list" && Array.isArray(entry.fallback) && typeof entry.fallback[0] !== "number",
  );
  expect(flag).toBeDefined();
  expect(list).toBeDefined();
  if (!flag || !list) return;
  expect(resolveVariable(flag.name, { [flag.name]: "On" })?.value).toBe(true);
  expect(resolveVariable(flag.name, { [flag.name]: "no" })?.value).toBe(false);
  expect(resolveVariable(flag.name, { [flag.name]: "maybe" })?.problem).toBe("The value is not a recognised switch word.");
  expect(resolveVariable(list.name, { [list.name]: " a, b ,,c " })?.value).toEqual(["a", "b", "c"]);
});

test("credential-shaped defaults are not stored and are marked as sensitive", () => {
  const sensitive = REGISTRY_ENTRIES.filter((entry) => entry.sensitive === true);
  expect(sensitive.map((entry) => entry.name)).toEqual([
    "DANACO_CODE_CLI_ACCESS_KEY",
    "DANACO_CODE_CLI_PROGRAMS_OAUTH_CLIENT_SECRET",
    "DANACO_CODE_CLI_TELEMETRY_HEADERS",
  ]);
  for (const entry of sensitive) expect(entry.fallback).toBe("");
});

test("the inspection lists every variable and the tabs group all entries", () => {
  const inspected = inspectRegistry({ DANACO_APP_COPY_PASSES: "7" });
  expect(inspected.length).toBe(909);
  expect(inspected.filter((item) => item.provenance === "environment").map((item) => item.entry.name)).toEqual([
    "DANACO_APP_COPY_PASSES",
  ]);
  const tabs = entriesByTab();
  expect([...tabs.values()].reduce((sum, list) => sum + list.length, 0)).toBe(909);
  expect(tabs.get("Code CLI / Interfejs danaco-code")?.length).toBe(1);
  expect(findEntry("DANACO_CODE_CLI_CODE_API_URL")?.fallback).toBe("");
  expect(tabs.get("")?.length).toBe(3);
});

test("unknown DANACO variables are reported unless declared elsewhere", () => {
  const env = { DANACO_APP_COPY_PASSES: "1", DANACO_MYSTERY: "x", DANACO_CACHE_NONSENSE: "5m", PATH: "/bin" };
  expect(unknownVariables(env)).toEqual(["DANACO_CACHE_NONSENSE", "DANACO_MYSTERY"]);
  expect(unknownVariables(env, ["DANACO_CACHE_NONSENSE"])).toEqual(["DANACO_MYSTERY"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
