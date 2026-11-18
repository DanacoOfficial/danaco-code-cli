// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przeniesienia wycofanego pola `output_format` do `output_config.format` przed wysłaniem.

import { describe, expect, test } from "bun:test";
import { normalizeOutputFormat } from "../../src/sdk/messages.ts";
import { serializeBody } from "../../src/sdk/wire.ts";

const BASE = { model: "claude-haiku-4-5", max_tokens: 10, messages: [{ role: "user" as const, content: "hi" }] };
const SCHEMA = { type: "json_schema", schema: { type: "object" } };

describe("structured output format", () => {
  test("parameters without output_format are returned unchanged", () => {
    expect(normalizeOutputFormat(BASE)).toBe(BASE);
  });

  test("output_format moves to output_config.format and keeps other output settings", () => {
    const result = normalizeOutputFormat({ ...BASE, output_format: SCHEMA, output_config: { effort: "low" } });
    expect(result).toEqual({ ...BASE, output_config: { effort: "low", format: SCHEMA } });
    expect(JSON.parse(serializeBody(result))).toEqual({ ...BASE, output_config: { effort: "low", format: SCHEMA } });
  });

  test("giving both fields is rejected with the message of the original", () => {
    expect(() => normalizeOutputFormat({ ...BASE, output_format: SCHEMA, output_config: { format: SCHEMA } })).toThrow(
      "Both output_format and output_config.format were provided. Please use only output_config.format (output_format is deprecated).",
    );
  });
});
