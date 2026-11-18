// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy limitów żądań przeniesionych z bramy: okno minutowe, kolejka w kolejności przyjścia,
// limit całego procesu i wygaśnięcie limitów zastąpionych dla klucza.

import { describe, expect, test } from "bun:test";
import { ClientLimits } from "../../src/gateway/index.ts";

describe("client limits", () => {
  test("the per-minute window rejects the request over the limit with the time to retry", async () => {
    let now = 100;
    const limits = new ClientLimits({ perMinute: 2, concurrent: 10, clock: () => now });
    expect((await limits.enter("a")).admitted).toBe(true);
    now = 110;
    expect((await limits.enter("a")).admitted).toBe(true);
    const third = await limits.enter("a");
    expect(third).toMatchObject({ admitted: false, retryAfterSeconds: 51 });
    now = 160;
    expect((await limits.enter("a")).admitted).toBe(true);
  });

  test("a request over the concurrency limit waits in the queue and is admitted when another leaves", async () => {
    const limits = new ClientLimits({ perMinute: 100, concurrent: 1, queueMax: 5, queueTimeoutSeconds: 5 });
    expect((await limits.enter("a")).admitted).toBe(true);
    const waiting = limits.enter("a");
    expect(limits.state()).toEqual({ inflight: 1, queued: 1 });
    limits.leave("a");
    expect((await waiting).admitted).toBe(true);
    expect(limits.state()).toEqual({ inflight: 1, queued: 0 });
  });

  test("without a queue the request over the limit is rejected at once", async () => {
    const limits = new ClientLimits({ perMinute: 100, concurrent: 1 });
    await limits.enter("a");
    expect(await limits.enter("a")).toMatchObject({ admitted: false, retryAfterSeconds: 1 });
  });

  test("a queued request is rejected after the queue timeout", async () => {
    const limits = new ClientLimits({ perMinute: 100, concurrent: 1, queueMax: 5, queueTimeoutSeconds: 0.02 });
    await limits.enter("a");
    const result = await limits.enter("a");
    expect(result.admitted).toBe(false);
    expect(result.reason).toContain("waited in the queue longer than 0 s");
    expect(limits.state().queued).toBe(0);
  });

  test("the process-wide limit applies across keys and overrides replace the defaults per key", async () => {
    const limits = new ClientLimits({ perMinute: 100, concurrent: 5, gatewayConcurrent: 2 });
    expect((await limits.enter("a")).admitted).toBe(true);
    expect((await limits.enter("b")).admitted).toBe(true);
    expect((await limits.enter("c")).admitted).toBe(false);
    limits.leave("a");
    limits.leave("b");
    expect((await limits.enter("d", [1, 1])).admitted).toBe(true);
    expect((await limits.enter("d")).admitted).toBe(false);
  });
});
