// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/context-management.test.ts
// Responsibility:   Testy czyszczenia wyników narzędzi natywnych, których treść wchodzi do rozmowy doręczeniem `<task-notification>`, a blok `tool_result` niesie tylko potwierdzenie `work-N`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContextManagement } from "@danaco-code-cli/engine/engine/context-management.ts";
import { deliveredResults, replaceDelivered } from "@danaco-code-cli/engine/engine/delivered-results.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-context-management-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const BODY = 30000;

function body(index: number): string {
  return String(index % 10).repeat(BODY);
}

/** Rozmowa z `count` wywołaniami Read narzędzia natywnego; wynik każdego przychodzi doręczeniem w następnej wiadomości. */
function nativeHistory(count: number): MessageParam[] {
  const history: MessageParam[] = [{ role: "user", content: "przeczytaj pliki" }];
  for (let index = 1; index <= count; index++) {
    history.push({ role: "assistant", content: [{ type: "tool_use", id: "toolu_" + String(index), name: "Read", input: { file_path: "/tmp/plik-" + String(index) } }] });
    const notification = `<task-notification>\nwork-${index} Read [done, 4 ms]\n${body(index)}\n\nwork-${index} Read [definicja]\nDefinicja narzędzia Read\n</task-notification>`;
    history.push({ role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_" + String(index), content: "work-" + String(index) }, { type: "text", text: notification }] });
  }
  history.push({ role: "assistant", content: "przeczytane" });
  return history;
}

function notificationOf(message: MessageParam | undefined): string {
  const block = typeof message?.content === "string" ? undefined : message?.content.find((item) => item.type === "text");
  return block?.type === "text" ? block.text : "";
}

function managed(history: MessageParam[], env: Record<string, string>, directory: string, records: [string, Record<string, unknown>][]) {
  return createContextManagement({ env, history, now: () => 10_000_000, directory: () => directory, record: (type, payload) => void records.push([type, payload]), notify: () => undefined, lastReplyAt: 0 });
}

test("the body of a native result is found under the heading of its work id and replaced in place", () => {
  const history = nativeHistory(2);
  const found = deliveredResults(history);
  expect([...found.keys()]).toEqual(["toolu_1", "toolu_2"]);
  expect(found.get("toolu_1")?.text).toBe(body(1));
  const message = history[2]!;
  expect(replaceDelivered(history, new Map([["toolu_1", "REF"]]))).toBe(1);
  expect(history[2]).toBe(message);
  expect(notificationOf(history[2])).toBe("<task-notification>\nwork-1 Read [done, 4 ms]\nREF\n\nwork-1 Read [definicja]\nDefinicja narzędzia Read\n</task-notification>");
  expect(deliveredResults(history).get("toolu_1")?.text).toBe("REF");
});

test("microcompaction after idle clears the delivered bodies of old native results and keeps the recent ones", () => {
  const directory = join(root, "off");
  const history = nativeHistory(8);
  const messages = [...history];
  const records: [string, Record<string, unknown>][] = [];
  const env = { DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING: "off", DANACO_CODE_CLI_CONTEXT_MICROCOMPACT_KEEP_RECENT: "2", DANACO_CODE_CLI_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS: "500" };
  managed(history, env, directory, records).beforeRequest("model-off");
  for (let index = 1; index <= 6; index++) {
    const path = join(directory, "tool-results", "toolu_" + String(index) + ".txt");
    expect(notificationOf(history[index * 2])).toContain(`work-${index} Read [done, 4 ms]\n<persisted-output>Tool result saved to: ${path}\n\nUse Read to view</persisted-output>\n\nwork-${index} Read [definicja]`);
    expect(readFileSync(path, "utf8")).toBe(body(index));
  }
  for (const index of [7, 8]) expect(notificationOf(history[index * 2])).toContain(body(index));
  expect(history.every((message, index) => message === messages[index])).toBe(true);
  expect(records.find(([type]) => type === "context.microcompact")?.[1]).toMatchObject({ toolsCleared: 6, toolsKept: 2, keepRecent: 2, trigger: "idle", deliveredCleared: 6 });
});

test("with the server edit on, the client clears the delivered bodies by the rules of the edit, which covers only tool_result blocks", () => {
  const directory = join(root, "on");
  const records: [string, Record<string, unknown>][] = [];
  const env = { DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING: "on", DANACO_CODE_CLI_CONTEXT_TOOL_CLEARING_KEEP: "2" };
  const few = nativeHistory(16);
  managed(few, env, join(root, "few"), records).beforeRequest("model-on");
  expect(deliveredResults(few).get("toolu_1")?.text).toBe(body(1));
  const many = nativeHistory(18);
  const context = managed(many, env, directory, records);
  context.beforeRequest("model-on");
  const remaining = deliveredResults(many);
  expect([...remaining].filter(([, result]) => result.text.startsWith("<persisted-output>")).map(([id]) => id)).toHaveLength(16);
  expect(remaining.get("toolu_18")?.text).toBe(body(18));
  expect(existsSync(join(directory, "tool-results", "toolu_1.txt"))).toBe(true);
  expect(context.decorate({ model: "model-on", max_tokens: 1, messages: many }).context_management?.edits.map((edit) => edit.type)).toEqual(["clear_tool_uses_20250919"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
