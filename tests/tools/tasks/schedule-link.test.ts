// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy powiązania zadań z harmonogramem: walidacja powiązania, wymagalność terminu, zamiana na
// zlecenie ScheduleWakeup, serializacja do metadanych oraz rejestr w pamięci.

import { describe, expect, test } from "bun:test";
import { ToolError } from "../../../src/tools/tool.ts";
import {
  METADATA_KEY,
  validateTaskScheduleLink,
  isLinkDue,
  linkToScheduleRequest,
  encodeScheduleLink,
  decodeScheduleLink,
  TaskScheduleRegistry,
} from "../../../src/tools/tasks/schedule-link.ts";
import type { TaskScheduleLink } from "../../../src/agents/shared-types.ts";

const NOW = 1_700_000_000_000;

describe("validateTaskScheduleLink", () => {
  test("A missing or blank taskId is rejected.", () => {
    expect(validateTaskScheduleLink({ taskId: "   " }).ok).toBe(false);
    const bad = validateTaskScheduleLink({ taskId: "" });
    expect(!bad.ok && bad.error).toBeInstanceOf(ToolError);
  });

  test("The taskId and cronId are trimmed and a blank cronId is rejected.", () => {
    const ok = validateTaskScheduleLink({ taskId: " 7 ", cronId: " cron-3 " });
    expect(ok.ok && ok.value).toEqual({ taskId: "7", cronId: "cron-3" });
    expect(validateTaskScheduleLink({ taskId: "7", cronId: "   " }).ok).toBe(false);
  });

  test("A time trigger needs a positive atMs and an event trigger a non-empty name.", () => {
    expect(validateTaskScheduleLink({ taskId: "7", trigger: { kind: "time", atMs: 0 } }).ok).toBe(false);
    expect(validateTaskScheduleLink({ taskId: "7", trigger: { kind: "event", event: " " } }).ok).toBe(false);
    const good = validateTaskScheduleLink({ taskId: "7", trigger: { kind: "event", event: " ci " } });
    expect(good.ok && good.value.trigger).toEqual({ kind: "event", event: "ci" });
  });
});

describe("isLinkDue", () => {
  test("Only a past time trigger is due.", () => {
    expect(isLinkDue({ taskId: "7", trigger: { kind: "time", atMs: NOW - 1 } }, NOW)).toBe(true);
    expect(isLinkDue({ taskId: "7", trigger: { kind: "time", atMs: NOW + 1 } }, NOW)).toBe(false);
    expect(isLinkDue({ taskId: "7", trigger: { kind: "event", event: "e" } }, NOW)).toBe(false);
    expect(isLinkDue({ taskId: "7" }, NOW)).toBe(false);
  });
});

describe("linkToScheduleRequest", () => {
  test("Without a trigger there is nothing to schedule.", () => {
    expect(linkToScheduleRequest({ taskId: "7" }, "p").ok).toBe(false);
  });

  test("A trigger yields a request; a blank prompt is omitted.", () => {
    const withPrompt = linkToScheduleRequest({ taskId: "7", trigger: { kind: "time", atMs: NOW } }, "  do it ");
    expect(withPrompt.ok && withPrompt.value).toEqual({ trigger: { kind: "time", atMs: NOW }, prompt: "do it" });
    const blank = linkToScheduleRequest({ taskId: "7", trigger: { kind: "event", event: "e" } }, "   ");
    expect(blank.ok && blank.value).toEqual({ trigger: { kind: "event", event: "e" } });
  });
});

describe("encode and decode", () => {
  test("A full link round-trips through task metadata.", () => {
    const link: TaskScheduleLink = { taskId: "7", trigger: { kind: "time", atMs: NOW }, cronId: "cron-3" };
    const metadata = { [METADATA_KEY]: encodeScheduleLink(link) };
    expect(decodeScheduleLink("7", metadata)).toEqual(link);
  });

  test("Missing, non-object, or malformed metadata decodes to undefined.", () => {
    expect(decodeScheduleLink("7", undefined)).toBeUndefined();
    expect(decodeScheduleLink("7", {})).toBeUndefined();
    expect(decodeScheduleLink("7", { [METADATA_KEY]: "nope" })).toBeUndefined();
    expect(decodeScheduleLink("7", { [METADATA_KEY]: { trigger: { kind: "time", atMs: -1 } } })).toBeUndefined();
  });

  test("A link with only a cronId decodes without a trigger.", () => {
    const metadata = { [METADATA_KEY]: { cronId: "cron-9" } };
    expect(decodeScheduleLink("7", metadata)).toEqual({ taskId: "7", cronId: "cron-9" });
  });
});

describe("TaskScheduleRegistry", () => {
  test("link stores and overwrites, get and list reflect it, unlink removes it.", () => {
    const registry = new TaskScheduleRegistry();
    expect(registry.link({ taskId: "7", trigger: { kind: "time", atMs: NOW } }).ok).toBe(true);
    expect(registry.link({ taskId: "7", cronId: "cron-3" }).ok).toBe(true);
    expect(registry.get("7")).toEqual({ taskId: "7", cronId: "cron-3" });
    expect(registry.list()).toHaveLength(1);
    expect(registry.unlink("7")).toBe(true);
    expect(registry.unlink("7")).toBe(false);
    expect(registry.get("7")).toBeUndefined();
  });

  test("An invalid link is rejected and not stored.", () => {
    const registry = new TaskScheduleRegistry();
    expect(registry.link({ taskId: "" }).ok).toBe(false);
    expect(registry.list()).toHaveLength(0);
  });

  test("due returns only links whose time trigger has passed.", () => {
    const registry = new TaskScheduleRegistry();
    registry.link({ taskId: "past", trigger: { kind: "time", atMs: NOW - 10 } });
    registry.link({ taskId: "future", trigger: { kind: "time", atMs: NOW + 10 } });
    registry.link({ taskId: "event", trigger: { kind: "event", event: "e" } });
    expect(registry.due(NOW).map((link) => link.taskId)).toEqual(["past"]);
  });
});
