// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przepisywania wpisów api_system w środku rozmowy.

import { expect, test } from "bun:test";
import { rewriteMidConversation, toWireWithClearAt } from "../../src/cache/midconv.ts";
import type { TranscriptEntry } from "../../src/cache/placement.ts";

const entries: TranscriptEntry[] = [
  { type: "user", message: { content: "a" } },
  { type: "api_system", message: { content: "reminder" }, ephemeralSuffix: "clear me" },
  { type: "api_system", message: { content: "" }, ephemeral: true },
  { type: "user", message: { content: "b" } },
];

test("midconv: with the feature disabled and no reminders nothing is rewritten", () => {
  expect(rewriteMidConversation(entries, false)).toBeUndefined();
});

test("midconv: ephemeral suffixes become clear_at system messages and empty ephemeral entries are dropped", () => {
  const rewrite = rewriteMidConversation(entries, true);
  expect(rewrite).toBeDefined();
  if (rewrite === undefined) return;
  expect(rewrite.clearAtAfter.get(1)).toBe("clear me");
  expect(rewrite.dropBase.has(2)).toBe(true);
  expect(rewrite.entries[1]?.ephemeralSuffix).toBeUndefined();
  expect(rewrite.entries[2]?.message.content).toBe("");
  const wire = toWireWithClearAt(["m0", "m1", "m2", "m3"], rewrite);
  expect(wire.wire).toEqual(["m0", "m1", { role: "system", content: "clear me", clear_at: "next_user_message" }, "m3"]);
  expect(wire.wireIndexOf).toEqual([0, 1, 3, 3, 4]);
});
