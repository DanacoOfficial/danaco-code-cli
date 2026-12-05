// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/chat-gate.test.ts
// Responsibility:   Testy sprawdzają, że w ciszy czatu tekst modelu znika ze wszystkich wierszy, wywołania narzędzi przechodzą, a okno odpowiedzi na wiadomość Danaco Official ciszę znosi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatGate, createChatFilter } from "@danaco-code-cli/engine/service/chat-gate.ts";

/** Katalogi tymczasowe utworzone przez testy tego pliku; usuwane po zakończeniu testów. */
const created: string[] = [];

/**
 * Tworzy katalog tymczasowy i zapamiętuje go do usunięcia po testach.
 *
 * @param prefix Przedrostek nazwy katalogu.
 * @returns Ścieżka katalogu.
 */
function makeDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  created.push(directory);
  return directory;
}

afterAll(() => {
  for (const directory of created) rmSync(directory, { recursive: true, force: true });
});


function gateFile(state: Record<string, unknown>): string {
  const path = join(makeDirectory("gate-"), "chat-gate.json");
  writeFileSync(path, JSON.stringify(state));
  return path;
}

const NOW = 1_800_000_000_000;

test("silence blocks model text but keeps tool calls", () => {
  const gate = new ChatGate(gateFile({ silent: true }), () => NOW, () => 0, 0);
  const filter = createChatFilter(gate);
  const assistant = {
    type: "assistant",
    message: { content: [{ type: "text", text: "hi" }, { type: "tool_use", id: "t1" }] },
  };
  expect(filter(assistant)).toEqual({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t1" }] },
  });
  const onlyText = { type: "assistant", message: { content: [{ type: "text", text: "hi" }] } };
  expect(filter(onlyText)).toBeUndefined();
  expect(filter({ type: "result", result: "secret" })).toEqual({ type: "result", result: "" });
});

test("a text block started in silence stays hidden until it stops", () => {
  const gate = new ChatGate(gateFile({ silent: true }), () => NOW, () => 0, 0);
  const filter = createChatFilter(gate);
  const start = { type: "content_block_start", index: 0, content_block: { type: "text" } };
  expect(filter({ type: "stream_event", event: start })).toBeUndefined();
  const delta = { type: "content_block_delta", index: 0 };
  expect(filter({ type: "stream_event", event: delta })).toBeUndefined();
  const stop = { type: "content_block_stop", index: 0 };
  expect(filter({ type: "stream_event", event: stop })).toBeUndefined();
  const tool = { type: "content_block_start", index: 1, content_block: { type: "tool_use" } };
  const toolRow = { type: "stream_event", event: tool };
  expect(filter(toolRow)).toEqual(toolRow);
});

test("the reply window or a missing file lifts the silence", () => {
  const window = gateFile({ silent: true, reply_until: NOW / 1000 + 60 });
  const open = new ChatGate(window, () => NOW, () => 0, 0);
  expect(open.closed()).toBe(false);
  const missing = new ChatGate("/nonexistent/chat-gate.json", () => NOW, () => 0, 0);
  expect(missing.closed()).toBe(false);
  expect(new ChatGate("", () => NOW, () => 0, 0).closed()).toBe(false);
  const quiet = new ChatGate(gateFile({ silent: false }), () => NOW, () => 0, 0);
  const result = { type: "result", result: "ok" };
  expect(createChatFilter(quiet)(result)).toEqual(result);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
