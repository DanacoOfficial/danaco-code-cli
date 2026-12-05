// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/segments.test.ts
// Responsibility:   Testy klasyfikacji bloków do segmentów `T0`, `T1` i `T2`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { classifyKind, orderedBySegment } from "@danaco-code-cli/engine/cache/segments.ts";
import type { Block } from "@danaco-code-cli/engine/cache/block.ts";

const rules = { t1MinAgeTurns: 3 };

test("segments: tools and system are classified as T0", () => {
  expect(classifyKind("tool", 0, rules)).toBe("T0");
  expect(classifyKind("system", 0, rules)).toBe("T0");
});

test("segments: project context is T1, old turns T1, fresh turns T2", () => {
  expect(classifyKind("context", 0, rules)).toBe("T1");
  expect(classifyKind("turn", 5, rules)).toBe("T1");
  expect(classifyKind("turn", 1, rules)).toBe("T2");
});

function block(id: string, segment: Block["segment"]): Block {
  return { id, kind: "turn", tokens: 1, hash: id, segment, pinned: false, age: 0 };
}

test("segments: ordering from T0 through T1 to T2 is validated", () => {
  expect(orderedBySegment([block("1", "T0"), block("2", "T0"), block("3", "T1"), block("4", "T2")])).toBe(true);
  expect(orderedBySegment([block("1", "T2"), block("2", "T0")])).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
