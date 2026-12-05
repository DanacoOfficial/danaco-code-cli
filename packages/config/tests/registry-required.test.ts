// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/registry-required.test.ts
// Responsibility:   Testy statusu wymaganej zmiennej wykazu i walidacji całego środowiska: brak zmiennej wymaganej jest błędem, wartość błędna wskazuje przyczynę, a środowisko bez błędów daje pustą listę.
// Dependencies:     bun:test, moduły config/registry, config/environment.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { resolveEntry, validateEnvironment } from "@danaco-code-cli/config/registry.ts";
import type { RegistryEntry } from "@danaco-code-cli/config/registry.ts";

/** Wpis próbny: wymagana liczba w zakresie 1–10. */
const REQUIRED: RegistryEntry = {
  name: "DANACO_CODE_CLI_REQUIRED_SAMPLE",
  kind: "number",
  fallback: null,
  tab: null,
  program: "test",
  description: "Zmienna próbna.",
  effect: "brak",
  execution: "brak",
  range: [1, 10],
  required: true,
};

test("a required variable that is not set is reported as invalid with the reason", () => {
  const resolved = resolveEntry(REQUIRED, {});
  expect(resolved.valid).toBe(false);
  expect(resolved.problem).toBe("The variable is required and is not set.");
  expect(resolveEntry(REQUIRED, { DANACO_CODE_CLI_REQUIRED_SAMPLE: "" }).valid).toBe(false);
});

test("a required variable that is set inside the range is accepted", () => {
  const resolved = resolveEntry(REQUIRED, { DANACO_CODE_CLI_REQUIRED_SAMPLE: "7" });
  expect(resolved.valid).toBe(true);
  expect(resolved.value).toBe(7);
  expect(resolved.provenance).toBe("environment");
});

test("a required variable outside the range keeps the range error", () => {
  const resolved = resolveEntry(REQUIRED, { DANACO_CODE_CLI_REQUIRED_SAMPLE: "11" });
  expect(resolved.valid).toBe(false);
  expect(resolved.problem).toBe("The value is above the maximum of 10.");
});

test("the empty environment is valid because no variable of the product is required", () => {
  expect(validateEnvironment({})).toEqual([]);
});

test("the validation lists every variable with a malformed value", () => {
  const issues = validateEnvironment({ DANACO_APP_COPY_PASSES: "abc", DANACO_CODE_CLI_CACHE_POLICY: "other" });
  expect(issues.map((issue) => issue.entry.name).sort()).toEqual(["DANACO_APP_COPY_PASSES", "DANACO_CODE_CLI_CACHE_POLICY"]);
});

test("the environment of the process comes only from the configuration module", () => {
  expect(processEnvironment()).toBe(process.env);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
