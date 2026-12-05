// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/schedule/schedule-wakeup.test.ts
// Responsibility:   Testy narzędzia ScheduleWakeup: ograniczenie opóźnienia, przetwarzanie wejścia (czas, zdarzenie, stop), mapowanie na zlecenie crona, wykonawca pamięciowy, resolver per sesja oraz definicja narzędzia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { PermissionDecision, ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import { ToolError } from "@danaco-code-cli/engine/tools/tool.ts";
import { resolveScheduleConfig } from "@danaco-code-cli/engine/tools/schedule/keys.ts";
import {
  WAKEUP,
  InMemoryWakeupScheduler,
  cachedWakeupResolver,
  clampDelay,
  parseWakeupInput,
  buildCronSpecForRequest,
  createScheduleWakeupTool,
} from "@danaco-code-cli/engine/tools/schedule/schedule-wakeup.ts";
import type { WakeupScheduler } from "@danaco-code-cli/engine/tools/schedule/schedule-wakeup.ts";
import type { ScheduleRequest } from "@danaco-code-cli/engine/agents/shared-types.ts";

/** Chwila odniesienia testów w milisekundach epoki. */
const NOW = 1_700_000_000_000;
/** Źródło losowości zwracające same zera; daje identyfikator `wake-` z szesnastoma zerami. */
const ZERO_RANDOM = (length: number): Uint8Array => new Uint8Array(length);

/** Buduje kontekst narzędzia; `env` steruje konfiguracją, `decision` bramką, `sessionId` sesją. */
function makeContext(options: { env?: EnvSource; decision?: PermissionDecision; sessionId?: string; now?: number } = {}): ToolContext {
  const now = options.now ?? NOW;
  const env = options.env ?? {};
  return {
    config: resolveConfig(env),
    env,
    clock: { now: () => now, monotonicNow: () => 0, setTimeout: () => () => undefined },
    signal: new AbortController().signal,
    cwd: "/tmp",
    session: { dir: "/tmp", id: options.sessionId ?? "s1" },
    emit: () => undefined,
    permission: async () => options.decision ?? { behavior: "allow" },
  };
}

describe("clampDelay", () => {
  const config = resolveScheduleConfig({});

  test("A value inside the window is not clamped.", () => {
    expect(clampDelay(300, config)).toEqual({ delaySeconds: 300, wasClamped: false });
  });

  test("Values below the minimum and above the maximum are clamped with the flag set.", () => {
    expect(clampDelay(0, config)).toEqual({ delaySeconds: 1, wasClamped: true });
    expect(clampDelay(10_000_000, config)).toEqual({ delaySeconds: 604800, wasClamped: true });
  });

  test("Custom bounds from the environment are honoured.", () => {
    const tight = resolveScheduleConfig({ DANACO_CODE_CLI_SCHEDULE_MIN_AHEAD_S: "60", DANACO_CODE_CLI_SCHEDULE_MAX_AHEAD_S: "3600" });
    expect(clampDelay(30, tight)).toEqual({ delaySeconds: 60, wasClamped: true });
    expect(clampDelay(5000, tight)).toEqual({ delaySeconds: 3600, wasClamped: true });
  });
});

describe("parseWakeupInput", () => {
  const config = resolveScheduleConfig({});

  test("stop=true yields a stop command.", () => {
    const parsed = parseWakeupInput({ stop: true }, NOW, config);
    expect(parsed.ok && parsed.value.kind).toBe("stop");
  });

  test("A non-boolean stop is rejected.", () => {
    const parsed = parseWakeupInput({ stop: "yes" }, NOW, config);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.error).toBeInstanceOf(ToolError);
  });

  test("A missing or too-long prompt is rejected.", () => {
    expect(parseWakeupInput({ delaySeconds: 100, reason: "r" }, NOW, config).ok).toBe(false);
    const long = parseWakeupInput({ delaySeconds: 100, reason: "r", prompt: "x".repeat(config.promptMax + 1) }, NOW, config);
    expect(long.ok).toBe(false);
  });

  test("A time trigger needs an integer delaySeconds and a reason.", () => {
    expect(parseWakeupInput({ prompt: "p" }, NOW, config).ok).toBe(false);
    expect(parseWakeupInput({ prompt: "p", delaySeconds: 100 }, NOW, config).ok).toBe(false);
    expect(parseWakeupInput({ prompt: "p", delaySeconds: 1.5, reason: "r" }, NOW, config).ok).toBe(false);
    const tooLong = parseWakeupInput({ prompt: "p", delaySeconds: 100, reason: "r".repeat(config.reasonMax + 1) }, NOW, config);
    expect(tooLong.ok).toBe(false);
  });

  test("A valid time trigger computes atMs from the clamped delay and carries the routine.", () => {
    const parsed = parseWakeupInput({ prompt: "do it", reason: "why", delaySeconds: 0, routine: "nightly" }, NOW, config);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.value.kind !== "schedule") return;
    expect(parsed.value.request.trigger).toEqual({ kind: "time", atMs: NOW + 1000 });
    expect(parsed.value.request.routine).toBe("nightly");
    expect(parsed.value.delay).toEqual({ delaySeconds: 1, wasClamped: true });
  });

  test("An event trigger skips the time requirements and carries no delay.", () => {
    const parsed = parseWakeupInput({ prompt: "p", event: "ci-green" }, NOW, config);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.value.kind !== "schedule") return;
    expect(parsed.value.request.trigger).toEqual({ kind: "event", event: "ci-green" });
    expect(parsed.value.delay).toBeUndefined();
    const tooLong = parseWakeupInput({ prompt: "p", event: "e".repeat(config.eventMax + 1) }, NOW, config);
    expect(tooLong.ok).toBe(false);
  });
});

describe("buildCronSpecForRequest", () => {
  test("A time trigger maps to a one-shot every-N-seconds cron spec.", () => {
    const request: ScheduleRequest = { trigger: { kind: "time", atMs: NOW + 300_000 }, prompt: "run" };
    const spec = buildCronSpecForRequest(request, NOW);
    expect(spec.ok && spec.value).toEqual({ schedule: "every 300s", message: "run", max_runs: 1, name: "wakeup" });
  });

  test("An event trigger has no cron mapping.", () => {
    const request: ScheduleRequest = { trigger: { kind: "event", event: "x" }, prompt: "run" };
    expect(buildCronSpecForRequest(request, NOW).ok).toBe(false);
  });
});

describe("InMemoryWakeupScheduler", () => {
  test("schedule stores a handle, list returns it, and cancelAll clears and counts.", async () => {
    const scheduler = new InMemoryWakeupScheduler(() => NOW, ZERO_RANDOM);
    const handle = await scheduler.schedule({ trigger: { kind: "time", atMs: NOW + 1000 }, prompt: "p" });
    expect(handle).toEqual({ id: "wake-0000000000000000", trigger: { kind: "time", atMs: NOW + 1000 }, createdAt: NOW });
    expect(await scheduler.list()).toHaveLength(1);
    expect(await scheduler.cancelAll()).toBe(1);
    expect(await scheduler.list()).toHaveLength(0);
  });
});

describe("cachedWakeupResolver", () => {
  test("The same session reuses one scheduler, different sessions get different ones.", () => {
    const resolve = cachedWakeupResolver(() => NOW);
    const a1 = resolve(makeContext({ sessionId: "a" }));
    const a2 = resolve(makeContext({ sessionId: "a" }));
    const b1 = resolve(makeContext({ sessionId: "b" }));
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
  });
});

describe("createScheduleWakeupTool", () => {
  /** Resolver zwracający przekazanego wykonawcę dla każdej sesji. */
  function fixedResolver(scheduler: WakeupScheduler): () => WakeupScheduler {
    return () => scheduler;
  }

  test("Name, side effects, schema fields, and the standard description layout are in place.", () => {
    const tool = createScheduleWakeupTool();
    expect(tool.name).toBe(WAKEUP);
    expect(tool.sideEffects).toBe("write");
    expect(Object.keys(tool.inputSchema.properties)).toEqual(["delaySeconds", "reason", "prompt", "event", "routine", "stop"]);
    expect(tool.description).toContain("# Instrukcje");
    expect(tool.description).toContain("NIE należy używać");
    expect(tool.description).toContain("Przykład:");
  });

  test("A time wakeup returns the scheduled timestamp, clamp flag, and handle id.", async () => {
    const scheduler = new InMemoryWakeupScheduler(() => NOW, ZERO_RANDOM);
    const tool = createScheduleWakeupTool(fixedResolver(scheduler));
    const result = await tool.run({ delaySeconds: 300, reason: "why", prompt: "run" }, makeContext());
    expect(result.data).toEqual({ id: "wake-0000000000000000", scheduledFor: NOW + 300_000, clampedDelaySeconds: 300, wasClamped: false, triggerKind: "time" });
    expect(await scheduler.list()).toHaveLength(1);
    expect(result.text).toContain("fires at");
  });

  test("stop cancels pending wakeups and reports the count.", async () => {
    const scheduler = new InMemoryWakeupScheduler(() => NOW, ZERO_RANDOM);
    await scheduler.schedule({ trigger: { kind: "event", event: "e" }, prompt: "p" });
    const tool = createScheduleWakeupTool(fixedResolver(scheduler));
    const result = await tool.run({ stop: true }, makeContext());
    expect(result.data).toMatchObject({ stopped: true, cancelledWakeups: 1, scheduledFor: 0 });
  });

  test("A denied permission and a malformed input both raise a ToolError.", async () => {
    const tool = createScheduleWakeupTool(fixedResolver(new InMemoryWakeupScheduler(() => NOW)));
    await expect(tool.run({ delaySeconds: 300, reason: "why", prompt: "run" }, makeContext({ decision: { behavior: "deny", reason: "no" } }))).rejects.toBeInstanceOf(ToolError);
    await expect(tool.run({ prompt: "run" }, makeContext())).rejects.toBeInstanceOf(ToolError);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
