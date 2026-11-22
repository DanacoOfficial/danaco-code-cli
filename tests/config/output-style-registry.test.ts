// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { resolveVariable } from "../../src/config/registry.ts";
import { resolveOutputStyleConfig } from "../../src/output-styles/index.ts";

test("the OUTPUT_STYLE member variables are registered with their fallbacks", () => {
  expect(resolveVariable("DANACO_OUTPUT_STYLE_SELECTED", {})?.value).toBe("default");
  expect(resolveVariable("DANACO_OUTPUT_STYLE_DIRECTORY", {})?.value).toBe("output-styles");
  expect(resolveVariable("DANACO_OUTPUT_STYLE_MAX_FILE_BYTES", {})?.value).toBe(1048576);
  expect(resolveVariable("DANACO_OUTPUT_STYLE_REMINDER", {})?.value).toBe(true);
});

test("the registry fallbacks agree with the OUTPUT_STYLE group reader", () => {
  const config = resolveOutputStyleConfig({});
  expect(resolveVariable("DANACO_OUTPUT_STYLE_SELECTED", {})?.value).toBe(config.selected);
  expect(resolveVariable("DANACO_OUTPUT_STYLE_DIRECTORY", {})?.value).toBe(config.directory);
  expect(resolveVariable("DANACO_OUTPUT_STYLE_MAX_FILE_BYTES", {})?.value).toBe(config.maxFileBytes);
  expect(resolveVariable("DANACO_OUTPUT_STYLE_REMINDER", {})?.value).toBe(config.reminder);
});
