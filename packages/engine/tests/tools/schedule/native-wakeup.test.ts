// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/schedule/native-wakeup.test.ts
// Responsibility:   Testy wykonawcy wybudzeń ScheduleWakeup na harmonogramie natywnym: jedno źródło terminów dla wybudzeń i narzędzi Cron.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { NativeCronWakeupScheduler, nativeWakeupResolver } from "@danaco-code-cli/engine/tools/schedule/native-wakeup.ts";
import { createScheduleWakeupTool } from "@danaco-code-cli/engine/tools/schedule/schedule-wakeup.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { openTestSession } from "../bindings/support.ts";
import type { TestSession } from "../bindings/support.ts";

const FIRE_DELAY_MS = 400;

let session: TestSession;
let wakeup: ToolDefinition;

beforeEach(() => {
  session = openTestSession();
  wakeup = createScheduleWakeupTool(nativeWakeupResolver(session.sessions));
});

/** Czeka, aż wykonawca zakończy zadania zlecone bez zdarzenia wyniku. */
async function settled(): Promise<void> {
  const executor = session.sessions.for(session.context()).native.executor;
  while (executor.works().some((work) => work.state === "running" || work.state === "queued")) await new Promise((resolve) => setTimeout(resolve, 10));
}

afterEach(async () => {
  await session.close();
});

test("a time wakeup becomes a one-off reminder of the native schedule and is visible in CronList", async () => {
  const result = await wakeup.run({ delaySeconds: 120, reason: "kontrola budowy", prompt: "Sprawdź wynik budowy." }, session.context());
  expect(result.text).toStartWith("ScheduleWakeup work-1: fires at ");
  const listed = await session.run("CronList", {});
  expect(listed.text).toContain("cron-1 [wakeup] active jednorazowo");
  const handles = await nativeWakeupResolver(session.sessions)(session.context()).list();
  expect(handles.map((handle) => [handle.id, handle.trigger.kind])).toEqual([["cron-1", "time"]]);
});

test("stop cancels the pending wakeups in the native schedule and leaves other schedule entries", async () => {
  await wakeup.run({ delaySeconds: 120, reason: "kontrola budowy", prompt: "Sprawdź wynik budowy." }, session.context());
  await session.run("CronCreate", { at: "2h", message: "Przypomnienie Operatora.", name: "inne" });
  const stopped = await wakeup.run({ stop: true }, session.context());
  expect(stopped.data).toMatchObject({ stopped: true, cancelledWakeups: 1 });
  await settled();
  const listed = await session.run("CronList", {});
  expect(listed.text).not.toContain("[wakeup]");
  expect(listed.text).toContain("[inne]");
});

test("the due wakeup enters the agent context as a delivery event with the prompt", async () => {
  const scheduler = new NativeCronWakeupScheduler(session.sessions.for(session.context()));
  const handle = await scheduler.schedule({ trigger: { kind: "time", atMs: Date.now() + FIRE_DELAY_MS }, prompt: "Wróć do zadania budowy." });
  expect(handle.trigger.kind).toBe("time");
  const fired = await session.seen((delivered) => delivered.text.includes("Wróć do zadania budowy."));
  expect(fired.event.tool).toBe("CronCreate");
  expect(await scheduler.list()).toEqual([]);
});

test("an event wakeup has no term and stays outside the native schedule", async () => {
  const scheduler = new NativeCronWakeupScheduler(session.sessions.for(session.context()));
  const handle = await scheduler.schedule({ trigger: { kind: "event", event: "build-finished" } });
  expect(handle.id).toStartWith("wake-");
  expect((await scheduler.list()).map((entry) => entry.trigger.kind)).toEqual(["event"]);
  expect(await scheduler.cancelAll()).toBe(1);
});

test("one scheduler serves one session directory", () => {
  const resolve = nativeWakeupResolver(session.sessions);
  expect(resolve(session.context())).toBe(resolve(session.context()));
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
