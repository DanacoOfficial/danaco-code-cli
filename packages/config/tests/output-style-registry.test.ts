// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/output-style-registry.test.ts
// Responsibility:   Moduł output-style-registry.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveVariable } from "@danaco-code-cli/config/registry.ts";
import { resolveOutputStyleConfig } from "@danaco-code-cli/engine/output-styles/index.ts";

test("the OUTPUT_STYLE member variables are registered with their fallbacks", () => {
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED", {})?.value).toBe("default");
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY", {})?.value).toBe("output-styles");
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES", {})?.value).toBe(1048576);
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER", {})?.value).toBe(true);
});

test("the registry fallbacks agree with the OUTPUT_STYLE group reader", () => {
  const config = resolveOutputStyleConfig({});
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_SELECTED", {})?.value).toBe(config.selected);
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_DIRECTORY", {})?.value).toBe(config.directory);
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_MAX_FILE_BYTES", {})?.value).toBe(config.maxFileBytes);
  expect(resolveVariable("DANACO_CODE_CLI_OUTPUT_STYLE_REMINDER", {})?.value).toBe(config.reminder);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
