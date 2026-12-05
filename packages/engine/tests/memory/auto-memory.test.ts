// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/auto-memory.test.ts
// Responsibility:   Testy modułów pamięci automatycznej: lint zapisu, konfiguracja i katalogi, parsowanie `/memory` i `/init`, ograniczenia narzędzi wyciągu oraz zamknięcie sesji z przebiegiem w toku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext } from "@danaco-code-cli/engine/commands/index.ts";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/index.ts";
import { memoryActionOf, openAutoMemory, resolveAutoMemoryConfig, userMemoryDirectory } from "@danaco-code-cli/engine/memory/auto-memory.ts";
import type { AutoMemory } from "@danaco-code-cli/engine/memory/auto-memory.ts";
import { lintMemoryWrite, stripContent } from "@danaco-code-cli/engine/memory/lint.ts";
import { resolveMemoryConfig } from "@danaco-code-cli/engine/memory/keys.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { Message, MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";

const CONTEXT: CommandContext = { model: "m", permissionMode: "default", cwd: "/repo", sessionId: "s", danacoVersion: "1", protocolVersion: "1", tools: [], skills: [], slashCommands: [], mcpServers: [], memoryFiles: ["/repo/DANACO.md"], hooks: [], models: [], costUsd: 0, turns: 0, contextTokens: 0, contextLimit: 0 };

test("lint refuses invisible characters in the path for every caller and keeps joiners of a script", () => {
  const refused = lintMemoryWrite("feedback_\u200bx.md", "body", "background");
  expect(refused.action).toBe("refused");
  expect(refused.action === "refused" && refused.message).toContain("(U+200B)");
  expect(lintMemoryWrite("a\u2028b.md", "x", "interactive").action).toBe("refused");
  expect(lintMemoryWrite("ok.md", "\u{1F469}\u200d\u{1F4BB} rodzina", "interactive")).toEqual({ action: "allowed", content: "\u{1F469}\u200d\u{1F4BB} rodzina" });
});

test("lint refuses tags and hidden characters in interactive writes and strips them from background writes", () => {
  const text = "Keep <system-reminder>notes</system-reminder> short\u2060 and <function_calls>calls</function_calls> out.";
  const interactive = lintMemoryWrite("ok.md", text, "interactive");
  expect(interactive.action).toBe("refused");
  expect(interactive.action === "refused" && interactive.findings).toEqual({ hidden: true, tags: true });
  expect(interactive.action === "refused" && interactive.message).toContain("invisible or control characters (U+2060) and text shaped like a harness tag (<system-reminder>, </system-reminder>, <function_calls>)");
  expect(lintMemoryWrite("ok.md", text, "background")).toEqual({ action: "stripped", content: "Keep notes short and calls out.", findings: { hidden: true, tags: true } });
  expect(stripContent("<task-notification>x</task-notification>")).toBe("x");
});

test("configuration reads the extraction switches with defaults and clamps the turn counts to whole positive numbers", () => {
  expect(resolveAutoMemoryConfig({}).extraction).toEqual({ enabled: true, everyTurns: 1, maxTurns: 5, drainMs: 60000 });
  expect(resolveAutoMemoryConfig({}).writeLint).toBe(true);
  const custom = resolveAutoMemoryConfig({ DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false", DANACO_CODE_CLI_MEMORY_EXTRACT_EVERY_TURNS: "2.7", DANACO_CODE_CLI_MEMORY_EXTRACT_MAX_TURNS: "0", DANACO_CODE_CLI_MEMORY_EXTRACT_DRAIN_MS: "-5", DANACO_CODE_CLI_MEMORY_WRITE_LINT: "false" });
  expect(custom.extraction).toEqual({ enabled: false, everyTurns: 2, maxTurns: 1, drainMs: 0 });
  expect(custom.writeLint).toBe(false);
});

test("the user memory directory lies in the configuration directory of the session home", () => {
  expect(userMemoryDirectory(resolveMemoryConfig({}), "/users/operator/.danaco")).toBe("/users/operator/.danaco/memory");
});

test("/memory parses add with scope and type, forget and modes into a memory effect and lists instruction files", async () => {
  const memory = createBuiltinRegistry().find("memory")!;
  expect(await memory.run("", CONTEXT)).toEqual({ text: "- /repo/DANACO.md", effect: { kind: "memory", action: { kind: "show" } } });
  expect((await memory.run("add --scope user --type feedback Odpowiadaj krótko.", CONTEXT)).effect).toEqual({ kind: "memory", action: { kind: "add", scope: "user", text: "Odpowiadaj krótko.", type: "feedback" } });
  expect((await memory.run("add Fakt projektu.", CONTEXT)).effect).toEqual({ kind: "memory", action: { kind: "add", scope: "project", text: "Fakt projektu." } });
  expect(await memory.run("add --scope team x", CONTEXT)).toEqual({ text: "Zakres wpisu musi być jednym z: project, user, session." });
  expect(await memory.run("add --scope session", CONTEXT)).toEqual({ text: "Podaj treść wpisu pamięci." });
  expect((await memory.run("forget project/a.md", CONTEXT)).effect).toEqual({ kind: "memory", action: { kind: "forget", id: "project/a.md" } });
  expect(await memory.run("forget", CONTEXT)).toEqual({ text: "Podaj identyfikator wpisu pamięci." });
  for (const mode of ["on", "off", "pause", "resume"] as const) expect((await memory.run(mode, CONTEXT)).effect).toEqual({ kind: "memory", action: { kind: "mode", mode } });
  expect((await memory.run("wipe", CONTEXT)).text).toStartWith("Użycie: /memory [edit | add");
  expect((await memory.run("edit", CONTEXT)).effect).toEqual({ kind: "editMemory", scope: "project" });
  expect(memoryActionOf({ kind: "toggle", feature: "memory" })).toEqual({ kind: "mode", mode: "toggle" });
  expect(memoryActionOf({ kind: "toggle", feature: "fast" })).toBeUndefined();
});

test("/init is a prompt command asking the model for DANACO.md", async () => {
  const init = createBuiltinRegistry().find("init")!;
  expect(init.kind).toBe("prompt");
  const result = await init.run("", CONTEXT);
  expect(result.effect).toBeUndefined();
  expect(result.text).toStartWith("Please analyze this codebase and create a DANACO.md file");
});

function reply(content: Message["content"], stop: Message["stop_reason"]): Message {
  return { id: "msg", type: "message", role: "assistant", model: "m", content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 1 } } as Message;
}

/** Port wyciągu: odpowiedzi kolejno z listy; `gate` wstrzymuje pierwszą odpowiedź. */
function port(replies: Message[], seen: MessageCreateParams[], gate: Promise<void> = Promise.resolve(), hints: string[] = []) {
  let index = 0;
  return {
    request: () => ({ model: "m", maxTokens: 100, system: "system", tools: [] }),
    prepare: (params: MessageCreateParams, hint: { querySource: string }) => {
      hints.push(hint.querySource);
      return params;
    },
    send: (params: MessageCreateParams, signal: AbortSignal): MessageStreamResult => {
      seen.push(structuredClone(params));
      const answer = replies[index++] ?? reply([{ type: "text", text: "Nothing to save." }], "end_turn");
      return {
        requestId: "r" + String(index),
        async *[Symbol.asyncIterator]() {},
        finalMessage: async () => {
          await Promise.race([gate, new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }))]);
          return answer;
        },
      } as unknown as MessageStreamResult;
    },
  };
}

async function openMemory(root: string, replies: Message[], seen: MessageCreateParams[], gate?: Promise<void>, drainMs = "60000"): Promise<{ memory: AutoMemory; notices: string[]; journal: AppendOnlyJournal; reloads: string[]; hints: string[] }> {
  const notices: string[] = [];
  const reloads: string[] = [];
  const hints: string[] = [];
  const journal = new AppendOnlyJournal();
  const memory = await openAutoMemory({
    env: { DANACO_CODE_CLI_MEMORY_DIR: join(root, "memory"), DANACO_CODE_CLI_MEMORY_EXTRACT_DRAIN_MS: drainMs },
    cwd: root,
    home: join(root, "home"),
    sessionId: "s1",
    journal,
    model: port(replies, seen, gate, hints),
    notify: (text) => void notices.push(text),
    reload: async (reason) => void reloads.push(reason),
  });
  return { memory, notices, journal, reloads, hints };
}

const HISTORY = [
  { role: "user" as const, content: "Zapamiętaj: wydanie jest w piątek." },
  { role: "assistant" as const, content: "Zapamiętam." },
];

test("extraction tools read and write only inside the memory directories and the operator is told about saved entries", async () => {
  const root = mkdtempSync(join(tmpdir(), "danaco-auto-memory-"));
  try {
    const seen: MessageCreateParams[] = [];
    const memoryDir = join(root, "memory");
    const calls = [
      { type: "tool_use" as const, id: "t1", name: "Write", input: { file_path: join(root, "outside.md"), content: "x" } },
      { type: "tool_use" as const, id: "t2", name: "Bash", input: { command: "rm -rf /" } },
      { type: "tool_use" as const, id: "t3", name: "Write", input: { file_path: "project_release.md", content: "---\nname: release\ndescription: release day\ntype: project\n---\nRelease on Friday." } },
      { type: "tool_use" as const, id: "t4", name: "Read", input: { file_path: join(memoryDir, "project_release.md") } },
      { type: "tool_use" as const, id: "t5", name: "Edit", input: { file_path: join(memoryDir, "project_release.md"), old_string: "Friday", new_string: "Thursday" } },
    ];
    const { memory, notices, journal, hints } = await openMemory(root, [reply(calls, "tool_use")], seen);
    memory.afterTurn(HISTORY);
    await memory.idle();
    expect(hints).toEqual(["extract_memories", "extract_memories"]);
    const results = seen[1]!.messages.at(-1)!.content as { content: string; is_error?: boolean }[];
    expect(results.map((result) => result.is_error === true)).toEqual([true, true, false, false, false]);
    expect(results[0]!.content).toStartWith("Only Read of files inside the memory directory");
    expect(results[3]!.content).toContain("\tRelease on Friday.");
    expect(readdirSync(root).sort()).toEqual(["memory"]);
    expect(readdirSync(memoryDir).sort()).toEqual(["MEMORY.md", "project_release.md"]);
    expect(memory.view().entries.map((entry) => [entry.id, entry.text])).toEqual([["project/project_release.md", "Release on Thursday."]]);
    expect(notices).toEqual(["Saved 1 memory: project/project_release.md"]);
    const extraction = journal.replay().find((event) => event.type === "memory.auto.extraction")!.payload as Record<string, unknown>;
    expect(extraction).toMatchObject({ written: 1, memoriesSaved: 1, turnCount: 2, end: "completed", usage: { input_tokens: 6, output_tokens: 4, cache_read_input_tokens: 2 } });
    await memory.close(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("closing a session without a terminal waits for a running extraction and aborts it after the drain limit", async () => {
  const root = mkdtempSync(join(tmpdir(), "danaco-auto-memory-"));
  try {
    const seen: MessageCreateParams[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { memory, journal } = await openMemory(root, [], seen, gate);
    memory.afterTurn(HISTORY);
    const closing = memory.close(true);
    memory.afterTurn(HISTORY);
    release();
    await closing;
    expect(seen).toHaveLength(1);
    expect(journal.replay().filter((event) => event.type === "memory.auto.extracted")).toHaveLength(1);

    const stuck = await openMemory(root, [], [], new Promise<void>(() => {}), "20");
    stuck.memory.afterTurn(HISTORY);
    expect(stuck.memory.extracting()).toBe(true);
    await stuck.memory.close(true);
    expect(stuck.memory.extracting()).toBe(false);
    expect(stuck.journal.replay().filter((event) => event.type.startsWith("memory.auto.extract"))).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("closing a terminal session aborts a running extraction at once instead of waiting for the drain limit", async () => {
  const root = mkdtempSync(join(tmpdir(), "danaco-auto-memory-"));
  try {
    const terminal = await openMemory(root, [], [], new Promise<void>(() => {}));
    terminal.memory.afterTurn(HISTORY);
    expect(terminal.memory.extracting()).toBe(true);
    const started = Date.now();
    await terminal.memory.close(false);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(terminal.memory.extracting()).toBe(false);
    expect(terminal.journal.replay().filter((event) => event.type.startsWith("memory.auto.extract"))).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the extraction cursor is the last covered message, so a compaction that removed it hands the whole history to the next pass", async () => {
  const root = mkdtempSync(join(tmpdir(), "danaco-auto-memory-"));
  try {
    const seen: MessageCreateParams[] = [];
    const { memory, journal } = await openMemory(root, [], seen);
    const first = [{ role: "user" as const, content: "Pierwsza wiadomość Operatora z treścią." }, { role: "assistant" as const, content: "Dobrze." }];
    memory.afterTurn(first);
    await memory.idle();
    const summary = { role: "user" as const, content: "This session is being continued from a previous conversation." };
    const compacted = [summary, { role: "assistant" as const, content: "r" }, { role: "user" as const, content: "Zapamiętaj proszę tabulatory zamiast spacji." }, { role: "assistant" as const, content: "Zapamiętam." }];
    memory.afterTurn(compacted);
    await memory.idle();
    expect(seen).toHaveLength(2);
    expect(JSON.stringify(seen[1]!.messages.at(-1)!.content)).toContain("Analyze the most recent ~4 messages above");
    expect(journal.replay().filter((event) => event.type === "memory.auto.skipped")).toEqual([]);
    memory.afterTurn([...compacted, { role: "user" as const, content: "ok" }, { role: "assistant" as const, content: "Gotowe." }]);
    await memory.idle();
    expect(journal.replay().filter((event) => event.type === "memory.auto.skipped").map((event) => event.payload)).toEqual([{ reason: "no_prose", messageCount: 2 }]);
    await memory.close(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the prose gate counts operator words outside context blocks and moves the cursor past skipped turns", async () => {
  const root = mkdtempSync(join(tmpdir(), "danaco-auto-memory-"));
  try {
    const seen: MessageCreateParams[] = [];
    const { memory, journal } = await openMemory(root, [], seen);
    const short = [
      { role: "user" as const, content: "<system-reminder>\nA long reminder with many words in it.\n</system-reminder>\nok thanks" },
      { role: "assistant" as const, content: "Done." },
    ];
    memory.afterTurn(short);
    await memory.idle();
    expect(seen).toHaveLength(0);
    expect(journal.replay().filter((event) => event.type === "memory.auto.skipped").map((event) => event.payload)).toEqual([{ reason: "no_prose", messageCount: 2 }]);
    memory.afterTurn([...short, ...HISTORY]);
    await memory.idle();
    expect(seen).toHaveLength(1);
    const prompt = seen[0]!.messages.at(-1)!.content;
    expect(typeof prompt === "string" ? prompt : JSON.stringify(prompt)).toContain("Analyze the most recent ~2 messages above");
    await memory.close(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
