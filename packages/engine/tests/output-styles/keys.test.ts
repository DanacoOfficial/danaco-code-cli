// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/output-styles/keys.test.ts
// Responsibility:   Moduł keys.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { groupNames } from "@danaco-code-cli/config/index.ts";
import { OUTPUT_STYLE, outputStyleVariableNames, resolveOutputStyleConfig } from "@danaco-code-cli/engine/output-styles/keys.ts";

test("the OUTPUT_STYLE group exposes the head variable and short member names only", () => {
  const names = groupNames(OUTPUT_STYLE);
  expect(names[0]).toBe("DANACO_CODE_CLI_OUTPUT_STYLE");
  expect(names.slice(1).every((name) => name.startsWith("DANACO_CODE_CLI_OUTPUT_STYLE_"))).toBe(true);
  expect(names).toContain("DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED");
  expect(names).toContain("DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY");
  expect(names).toContain("DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES");
  expect(names).toContain("DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER");
});

test("the variable name list equals the group names and covers the selection for background agents", () => {
  expect(outputStyleVariableNames()).toEqual(groupNames(OUTPUT_STYLE));
  expect(outputStyleVariableNames()).toContain("DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED");
});

test("the reminder is on by default and a false value switches it off", () => {
  expect(resolveOutputStyleConfig({}).reminder).toBe(true);
  expect(resolveOutputStyleConfig({ DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER: "false" }).reminder).toBe(false);
});

test("an empty environment resolves to the documented defaults", () => {
  const config = resolveOutputStyleConfig({});
  expect(config.selected).toBe("default");
  expect(config.directory).toBe("output-styles");
  expect(config.maxFileBytes).toBe(1048576);
});

test("environment values override the defaults through the injected source", () => {
  const config = resolveOutputStyleConfig({
    DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "Explanatory",
    DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY: "styles",
    DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES: "2048",
  });
  expect(config.selected).toBe("Explanatory");
  expect(config.directory).toBe("styles");
  expect(config.maxFileBytes).toBe(2048);
});

test("an empty selected value falls back to the default style", () => {
  expect(resolveOutputStyleConfig({ DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED: "" }).selected).toBe("default");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
