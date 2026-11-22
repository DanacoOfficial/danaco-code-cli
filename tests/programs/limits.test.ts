// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy limitów transportu MCP: domyślne czasy, limit wyniku z tokenów oraz wpływ kluczy MCP i
// rdzenia na rozmiar wyniku.

import { describe, expect, test } from "bun:test";
import { buildTransportLimits, maxOutputBytes, outputTokens } from "../../src/programs/limits.ts";

describe("buildTransportLimits", () => {
  test("defaults use the base connect timeout, a finite call timeout and the core token budget", () => {
    const limits = buildTransportLimits({});
    expect(limits.connectTimeoutMs).toBe(30000);
    // Brak klucza nie może dawać callTimeoutMs=0, ponieważ milczący serwer blokowałby wywołanie bez końca.
    expect(limits.callTimeoutMs).toBe(60000);
    expect(limits.callTimeoutMs).toBeGreaterThan(0);
    expect(limits.maxOutputBytes).toBe(25000 * 2);
  });

  test("a configured positive call timeout is read, and a non-positive value falls back to the finite default", () => {
    const limits = buildTransportLimits({ DANACO_PROGRAMS_CONNECT_TIMEOUT_MS: "5000", DANACO_PROGRAMS_CALL_TIMEOUT_MS: "2500" });
    expect(limits.connectTimeoutMs).toBe(5000);
    expect(limits.callTimeoutMs).toBe(2500);
    expect(buildTransportLimits({ DANACO_PROGRAMS_CALL_TIMEOUT_MS: "-10" }).callTimeoutMs).toBe(60000);
    expect(buildTransportLimits({ DANACO_PROGRAMS_CALL_TIMEOUT_MS: "0" }).callTimeoutMs).toBe(60000);
  });
});

describe("output budget", () => {
  test("the MCP token key wins when it is positive", () => {
    expect(outputTokens({ DANACO_PROGRAMS_MAX_OUTPUT_TOKENS: "1000" })).toBe(1000);
    expect(maxOutputBytes({ DANACO_PROGRAMS_MAX_OUTPUT_TOKENS: "1000" })).toBe(2000);
  });

  test("a zero MCP key falls back to the core output tokens default", () => {
    expect(outputTokens({ DANACO_PROGRAMS_MAX_OUTPUT_TOKENS: "0" })).toBe(25000);
    expect(outputTokens({ DANACO_PROGRAMS_MAX_OUTPUT_TOKENS: "0", DANACO_TOOLS_CORE_OUTPUT_TOKENS: "4000" })).toBe(4000);
  });

  test("the chars-per-token key scales the byte budget", () => {
    expect(maxOutputBytes({ DANACO_PROGRAMS_MAX_OUTPUT_TOKENS: "100", DANACO_TOOLS_CORE_CHARS_PER_TOKEN: "3" })).toBe(300);
  });

  test("the budget never drops below one byte", () => {
    expect(maxOutputBytes({ DANACO_PROGRAMS_MAX_OUTPUT_TOKENS: "0", DANACO_TOOLS_CORE_OUTPUT_TOKENS: "0" })).toBeGreaterThanOrEqual(1);
  });
});
