// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { groupNames } from "../../src/config/index.ts";
import { OUTPUT_STYLE, resolveOutputStyleConfig } from "../../src/output-styles/keys.ts";

test("the OUTPUT_STYLE group exposes the head variable and short member names only", () => {
  const names = groupNames(OUTPUT_STYLE);
  expect(names[0]).toBe("DANACO_CODE_CLI_OUTPUT_STYLE");
  expect(names.slice(1).every((name) => name.startsWith("DANACO_OUTPUT_STYLE_"))).toBe(true);
  expect(names).toContain("DANACO_OUTPUT_STYLE_SELECTED");
  expect(names).toContain("DANACO_OUTPUT_STYLE_DIRECTORY");
  expect(names).toContain("DANACO_OUTPUT_STYLE_MAX_FILE_BYTES");
});

test("an empty environment resolves to the documented defaults", () => {
  const config = resolveOutputStyleConfig({});
  expect(config.selected).toBe("default");
  expect(config.directory).toBe("output-styles");
  expect(config.maxFileBytes).toBe(1048576);
});

test("environment values override the defaults through the injected source", () => {
  const config = resolveOutputStyleConfig({
    DANACO_OUTPUT_STYLE_SELECTED: "Explanatory",
    DANACO_OUTPUT_STYLE_DIRECTORY: "styles",
    DANACO_OUTPUT_STYLE_MAX_FILE_BYTES: "2048",
  });
  expect(config.selected).toBe("Explanatory");
  expect(config.directory).toBe("styles");
  expect(config.maxFileBytes).toBe(2048);
});

test("an empty selected value falls back to the default style", () => {
  expect(resolveOutputStyleConfig({ DANACO_OUTPUT_STYLE_SELECTED: "" }).selected).toBe("default");
});
