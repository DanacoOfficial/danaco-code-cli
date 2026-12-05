// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/coverage.test.ts
// Responsibility:   Testy detektora pokrycia: wykrywanie endpointu zdejmującego znaczniki i znacznik api_system.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { apiSystemMarkerUnsupported, assessCoverage } from "@danaco-code-cli/engine/cache/coverage.ts";
import type { CoverageState } from "@danaco-code-cli/engine/cache/coverage.ts";
import type { Usage } from "@danaco-code-cli/sdk/types.ts";

const keys = resolveCacheKeys({});
const usage = (input: number, read: number, creation: number): Usage => ({ input_tokens: input, output_tokens: 1, cache_read_input_tokens: read, cache_creation_input_tokens: creation });

test("coverage: three consecutive large uncovered requests fire once and later requests report already fired", () => {
  const states = new Map<string, CoverageState>();
  expect(assessCoverage(states, "main", usage(30000, 0, 0), keys)).toEqual({ kind: "counted", consecutive: 1 });
  expect(assessCoverage(states, "main", usage(30000, 0, 0), keys)).toEqual({ kind: "counted", consecutive: 2 });
  expect(assessCoverage(states, "main", usage(30000, 0, 0), keys).kind).toBe("fire");
  expect(assessCoverage(states, "main", usage(30000, 0, 0), keys)).toEqual({ kind: "already_fired" });
});

test("coverage: cache evidence confirms once, stays healthy afterwards and resets the counter", () => {
  const states = new Map<string, CoverageState>();
  assessCoverage(states, "main", usage(30000, 0, 0), keys);
  expect(assessCoverage(states, "main", usage(30000, 25000, 5000), keys)).toEqual({ kind: "confirm" });
  expect(assessCoverage(states, "main", usage(30000, 25000, 5000), keys)).toEqual({ kind: "healthy" });
  expect(assessCoverage(states, "main", usage(30000, 0, 0), keys)).toEqual({ kind: "counted", consecutive: 1 });
});

test("coverage: small inputs are healthy, missing usage is reported and the cache creation buckets count as evidence", () => {
  const states = new Map<string, CoverageState>();
  expect(assessCoverage(states, "a", usage(100, 0, 0), keys)).toEqual({ kind: "healthy" });
  expect(assessCoverage(states, "a", undefined, keys)).toEqual({ kind: "no_usage" });
  const buckets: Usage = { input_tokens: 30000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 4000, ephemeral_1h_input_tokens: 0 } };
  expect(assessCoverage(states, "b", buckets, keys)).toEqual({ kind: "confirm" });
});

test("coverage: an api_system marker is unsupported when no usage arrives or a write happens below the input threshold", () => {
  expect(apiSystemMarkerUnsupported(undefined, keys)).toBe(true);
  expect(apiSystemMarkerUnsupported(usage(500, 0, 300), keys)).toBe(true);
  expect(apiSystemMarkerUnsupported(usage(5000, 0, 300), keys)).toBe(false);
  expect(apiSystemMarkerUnsupported(usage(500, 400, 0), keys)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
