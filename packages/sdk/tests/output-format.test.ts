// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/tests/output-format.test.ts
// Responsibility:   Testy przeniesienia wycofanego pola `output_format` do `output_config.format` przed wysłaniem.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { normalizeOutputFormat } from "@danaco-code-cli/sdk/messages.ts";
import { serializeBody } from "@danaco-code-cli/sdk/wire.ts";

const BASE = { model: "danaco-haiku-4-5", max_tokens: 10, messages: [{ role: "user" as const, content: "hi" }] };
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
