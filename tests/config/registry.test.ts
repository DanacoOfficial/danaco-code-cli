// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestru zmiennych środowiska: kompletność, rozstrzyganie wartości, walidacja i inspekcja.

import { expect, test } from "bun:test";
import {
  REGISTRY_ENTRIES,
  entriesByTab,
  findEntry,
  inspectRegistry,
  registryNames,
  resolveVariable,
  unknownVariables,
} from "../../src/config/index.ts";

test("the registry carries every variable of the server registry exactly once", () => {
  expect(REGISTRY_ENTRIES.length).toBe(800);
  expect(new Set(registryNames()).size).toBe(800);
  expect(registryNames()).toEqual([...registryNames()].sort());
});

test("an entry is found by its name and an unknown name yields nothing", () => {
  expect(findEntry("DANACO_API_GATEWAY_PORT")?.kind).toBe("number");
  expect(findEntry("DANACO_DOES_NOT_EXIST")).toBeUndefined();
  expect(resolveVariable("DANACO_DOES_NOT_EXIST", {})).toBeUndefined();
});

test("a variable missing from the environment resolves to its default", () => {
  const resolved = resolveVariable("DANACO_TEST_VALIDITY_HOURS", {});
  expect(resolved?.value).toBe(20);
  expect(resolved?.provenance).toBe("default");
  expect(resolved?.valid).toBe(true);
  expect(resolveVariable("DANACO_TEST_VALIDITY_HOURS", { DANACO_TEST_VALIDITY_HOURS: "" })?.provenance).toBe("default");
});

test("a number inside the range is taken from the environment", () => {
  const resolved = resolveVariable("DANACO_TEST_VALIDITY_HOURS", { DANACO_TEST_VALIDITY_HOURS: "48" });
  expect(resolved?.value).toBe(48);
  expect(resolved?.provenance).toBe("environment");
});

test("a number outside the range or a non-number falls back to the default with a problem", () => {
  const high = resolveVariable("DANACO_TEST_VALIDITY_HOURS", { DANACO_TEST_VALIDITY_HOURS: "500" });
  expect(high?.valid).toBe(false);
  expect(high?.value).toBe(20);
  expect(high?.problem).toBe("The value is above the maximum of 168.");
  const low = resolveVariable("DANACO_TEST_VALIDITY_HOURS", { DANACO_TEST_VALIDITY_HOURS: "0" });
  expect(low?.problem).toBe("The value is below the minimum of 1.");
  const text = resolveVariable("DANACO_TEST_VALIDITY_HOURS", { DANACO_TEST_VALIDITY_HOURS: "abc" });
  expect(text?.problem).toBe("The value is not a number.");
  const blank = resolveVariable("DANACO_TEST_VALIDITY_HOURS", { DANACO_TEST_VALIDITY_HOURS: "  " });
  expect(blank?.problem).toBe("The value is not a number.");
});

test("a text variable with allowed values rejects any other value", () => {
  const accepted = resolveVariable("DANACO_ACCOUNT_CONFIG_DIR", { DANACO_ACCOUNT_CONFIG_DIR: "config" });
  expect(accepted?.value).toBe("config");
  const rejected = resolveVariable("DANACO_ACCOUNT_CONFIG_DIR", { DANACO_ACCOUNT_CONFIG_DIR: "other" });
  expect(rejected?.valid).toBe(false);
  expect(rejected?.problem).toBe("The value is not one of: memory, config.");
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
    "DANACO_ACCESS_KEY",
    "DANACO_API_GATEWAY_SESSION_CREDENTIAL_PREFIX",
    "DANACO_API_GATEWAY_STATIC_PLACEHOLDER_PREFIX",
    "DANACO_AUTH_API_KEY",
    "DANACO_AUTH_TOKEN",
    "DANACO_PROGRAMS_OAUTH_CLIENT_SECRET",
    "DANACO_TELEMETRY_HEADERS",
    "DANACO_USER_TOKEN",
  ]);
  for (const entry of sensitive) expect(entry.fallback).toBe("");
});

test("the inspection lists every variable and the tabs group all entries", () => {
  const inspected = inspectRegistry({ DANACO_API_GATEWAY_PORT: "19000" });
  expect(inspected.length).toBe(800);
  expect(inspected.filter((item) => item.provenance === "environment").map((item) => item.entry.name)).toEqual([
    "DANACO_API_GATEWAY_PORT",
  ]);
  const tabs = entriesByTab();
  expect([...tabs.values()].reduce((sum, list) => sum + list.length, 0)).toBe(800);
  expect(tabs.get("Code CLI / Brama API")?.length).toBe(59);
  expect(tabs.get("")?.length).toBe(9);
});

test("unknown DANACO variables are reported unless declared elsewhere", () => {
  const env = { DANACO_API_GATEWAY_PORT: "1", DANACO_MYSTERY: "x", DANACO_CACHE_NONSENSE: "5m", PATH: "/bin" };
  expect(unknownVariables(env)).toEqual(["DANACO_CACHE_NONSENSE", "DANACO_MYSTERY"]);
  expect(unknownVariables(env, ["DANACO_CACHE_NONSENSE"])).toEqual(["DANACO_MYSTERY"]);
});

test("a list whose default holds numbers accepts only numbers", () => {
  const name = "DANACO_API_GATEWAY_EXCLUDING_STATUS_CODES";
  expect(resolveVariable(name, {})?.value).toEqual([401, 403, 429]);
  expect(resolveVariable(name, { [name]: "500, 502" })?.value).toEqual([500, 502]);
  const rejected = resolveVariable(name, { [name]: "500, abc" });
  expect(rejected?.valid).toBe(false);
  expect(rejected?.problem).toBe("A list item is not a number.");
});
