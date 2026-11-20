// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy pomiaru limitów kont porównywane z wynikami oryginalnej bramy zapisanymi przez
// generate-limits-fixtures.py.

import { describe, expect, test } from "bun:test";
import original from "./fixtures/original-limits.json";
import { AccountLimitsState, evaluateResponse, utilization } from "../../src/gateway/local/index.ts";

describe("account limit measurement compared with the original gateway", () => {
  test("every response gives the same account entry and utilization as the original", () => {
    for (const item of original.cases) {
      const entry = evaluateResponse(item.status, item.headers as Record<string, string>, original.now, [401, 403], [
        item.error[0] ?? "",
        item.error[1] ?? "",
      ]);
      expect<unknown>(JSON.parse(JSON.stringify(entry))).toEqual(item.entry);
      expect<unknown>(utilization(entry, original.now) ?? null).toEqual(item.utilization);
    }
  });

  test("a rejection limited to another window marks only the model and keeps the account usable", () => {
    const state = new AccountLimitsState(undefined, () => 1000);
    const headers = {
      "anthropic-ratelimit-unified-opus-status": "rejected",
      "anthropic-ratelimit-unified-opus-reset": "2000",
      "anthropic-ratelimit-unified-opus-utilization": "1",
    };
    const entry = state.recordResponse("account-1", 429, headers, "traffic", "danaco-opus-4-1");
    expect(entry?.state).toBe("ok");
    expect(entry?.model_limits?.["danaco-opus-4-1"]).toEqual({ http: 429, reset: 2000, checked_at: 1000 });
    expect(state.recordResponse("account-1", 500, {}, "traffic")).toBeUndefined();
  });
});
