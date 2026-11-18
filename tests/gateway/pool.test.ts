// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy puli kont: ciąg 500 operacji odtwarzany na puli silnika i porównywany krok po kroku z
// wynikami oryginalnej puli bramy zapisanymi w fixtures/original-pool.json.

import { describe, expect, test } from "bun:test";
import scenario from "./fixtures/original-pool.json";
import { AccountPool, requestSession } from "../../src/gateway/pool.ts";
import type { ExclusionKind, RequestRole } from "../../src/gateway/index.ts";

/** Jeden krok scenariusza z pliku wzorców. */
interface Step {
  op: string;
  role?: string;
  session?: string | null;
  model?: string | null;
  utils?: Record<string, number>;
  tried?: string[];
  order?: string[];
  result?: unknown;
  account?: string;
  status?: number;
  headers?: Record<string, string>;
  error?: string[];
  seconds?: number;
  until?: number;
  kind?: string;
  snapshot: { exclusions: unknown[]; inflight: Record<string, number>; main: Record<string, string> };
  replace: Record<string, number>;
  excluded: boolean[];
}

/** Zamienia `null` z pliku wzorców na `undefined`. */
function optional(value: string | null | undefined): string | undefined {
  return value ?? undefined;
}

describe("account pool compared with the original gateway", () => {
  test("every step of the 500-operation scenario gives the same result and state", () => {
    let now = scenario.start;
    const pool = new AccountPool({ accounts: () => [...scenario.accounts].reverse(), clock: () => now }, {
      mainSessionReserveThreshold: 0.9,
    });
    const names = ["account-1", "account-2", "account-3", "account-4", "account-5", "account-10"];
    for (const [index, raw] of (scenario.steps as Step[]).entries()) {
      const step = raw;
      const label = `step ${index} ${step.op}`;
      switch (step.op) {
        case "pick": {
          const role = step.role as RequestRole;
          const tried = new Set(step.tried ?? []);
          expect<unknown>([label, pool.order(role, optional(step.session), step.model, step.utils, tried)]).toEqual([label, step.order ?? []]);
          expect<unknown>([label, pool.pick(role, optional(step.session), step.model, step.utils, tried) ?? null]).toEqual([label, step.result]);
          break;
        }
        case "accepted":
          pool.accepted(step.account ?? "", step.role as RequestRole, optional(step.session));
          break;
        case "reject": {
          const result = pool.reject(step.account ?? "", step.status ?? 0, step.headers ?? {}, step.model, [
            step.error?.[0] ?? "",
            step.error?.[1] ?? "",
          ]);
          const infinite = result.until === Number.POSITIVE_INFINITY;
          expect<unknown>([label, result.kind, result.model, result.window, infinite, infinite ? null : result.until]).toEqual([
            label,
            ...Object.values(step.result as Record<string, unknown>).slice(0, 4),
            (step.result as { until: number | null }).until,
          ]);
          break;
        }
        case "acquire":
          pool.acquire(step.account ?? "");
          break;
        case "release":
          pool.release(step.account ?? "");
          break;
        case "advance":
          now += step.seconds ?? 0;
          break;
        case "touch":
          pool.touchMain(optional(step.session));
          break;
        case "expire": {
          const gone = pool.expire().map(([account, value]) => `${account}|${value.model}|${value.kind}`).sort();
          expect<unknown>([label, gone]).toEqual([label, step.result]);
          break;
        }
        case "clear":
          expect<unknown>([label, pool.clear(step.account ?? "").length]).toEqual([label, step.result]);
          break;
        case "clear_model":
          expect<unknown>([label, pool.clearModel(step.account ?? "", step.model ?? "").length]).toEqual([label, step.result]);
          break;
        case "next_return":
          expect<unknown>([label, pool.nextReturn(step.model) ?? null]).toEqual([label, step.result]);
          break;
        case "restore":
          pool.restore(step.account ?? "", step.until ?? 0, step.kind as ExclusionKind, null, step.model ?? "", 0);
          break;
      }
      const snapshot = pool.snapshot();
      expect<unknown>([label, snapshot.exclusions, snapshot.inflight, snapshot.mainSessions]).toEqual([
        label,
        step.snapshot.exclusions,
        step.snapshot.inflight,
        step.snapshot.main,
      ]);
      expect<unknown>([label, pool.replaceAccounts()]).toEqual([label, step.replace]);
      expect<unknown>([label, names.map((name) => pool.excluded(name, "claude-opus-4-1"))]).toEqual([label, step.excluded]);
    }
  });

  test("the session identifier is read from the session header or from the request metadata", () => {
    expect(requestSession({ "x-claude-code-session-id": "abcdefgh-1234" }, undefined)).toBe("abcdefgh-1234");
    expect(requestSession({}, new TextEncoder().encode('{"metadata":{"user_id":"user_x_session_0123abcd-ef"}}'))).toBe("0123abcd-ef");
    expect(requestSession({ "x-claude-code-session-id": "short" }, undefined)).toBeUndefined();
  });
});
