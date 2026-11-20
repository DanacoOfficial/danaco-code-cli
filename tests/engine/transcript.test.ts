// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zapisu rozmowy do transkryptu JSONL i jego odczytu: łańcuch uuid, bloki dołączone do wiadomości,
// odcięcie rozmowy, kompakcja, wiersz urwany przez przerwanie procesu i migracja `history.json`.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEngineKeys } from "../../src/engine/keys.ts";
import { LoopSignals } from "../../src/engine/signals.ts";
import { toParam, toolResult } from "../../src/engine/loop.ts";
import type { LoopEvents, ToolCall } from "../../src/engine/loop.ts";
import type { TurnRecord } from "../../src/engine/turns.ts";
import type { ContentBlock, Message, MessageParam } from "../../src/sdk/types.ts";
import { openSessionStore } from "../../src/session/store.ts";
import { loadEntries, parseTranscript, readTranscriptFile } from "../../src/session/transcript-reader.ts";
import { migratedEntries } from "../../src/session/migrate.ts";
import type { SessionLaunch, SessionStore, TranscriptEntry } from "../../src/session/types.ts";

type Row = Record<string, unknown>;

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-transcript-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function env(): Record<string, string> {
  return { DANACO_ENGINE_SESSIONS_ROOT: join(root, "sessions") };
}

function open(launch: SessionLaunch = { kind: "new", persist: true }): Promise<SessionStore> {
  return openSessionStore(readEngineKeys(env()), launch, { env: env(), cwd: root, model: "m" });
}

function resume(sessionId: string): Promise<SessionStore> {
  return open({ kind: "resume", target: { sessionId }, fork: false, persist: true });
}

function reply(id: string, content: ContentBlock[], stop: "end_turn" | "tool_use" = "end_turn"): Message {
  return { id, type: "message", role: "assistant", model: "m", content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 2 } } as Message;
}

function text(value: string): ContentBlock {
  return { type: "text", text: value } as ContentBlock;
}

function rows(path: string): Row[] {
  return parseTranscript(readFileSync(path, "utf8")).entries as unknown as Row[];
}

function conversation(path: string): Row[] {
  return rows(path).filter((row) => typeof row["uuid"] === "string");
}

/** Rozmowa prowadzona jak przez pętlę: historia, rekordy tur, sygnały tur i zdarzenia pętli. */
class Conversation {
  readonly history: MessageParam[];
  readonly turns: TurnRecord[];
  readonly signals = new LoopSignals();
  readonly events: LoopEvents;

  constructor(store: SessionStore) {
    this.history = [...(store.restored?.messages ?? [])];
    this.turns = [...(store.restored?.turns ?? [])];
    this.events = store.follow(this.signals, this.history, this.turns)({});
  }

  prompt(value: string): void {
    const number = (this.turns.at(-1)?.number ?? 0) + 1;
    this.turns.push({ number, message: value, startedAt: Date.now(), endedAt: null, index: this.history.length });
    this.history.push({ role: "user", content: value });
    this.signals.emit({ type: "turn_start", turn: number, at: Date.now(), origin: "operator", text: value });
  }

  answer(message: Message, requestId: string): void {
    this.events.message?.(message, requestId);
    this.history.push({ role: "assistant", content: message.content.map(toParam) });
  }

  tool(call: ToolCall, content: string): void {
    this.events.toolStart?.(call);
    const outcome = { content, isError: false };
    this.events.toolEnd?.(call, outcome);
    this.history.push({ role: "user", content: [toolResult(call, outcome)] });
  }

  end(): void {
    const record = this.turns.at(-1);
    if (record === undefined) return;
    record.endedAt = Date.now();
    this.signals.emit({ type: "turn_end", turn: record.number, at: record.endedAt, origin: "operator", end: "completed", report: "", steps: 1, background: 0 });
  }
}

test("a turn with a tool call is appended as one uuid chain and read back as the same history and turns", async () => {
  const store = await open();
  const talk = new Conversation(store);
  const call: ToolCall = { id: "call-1", name: "Bash", input: { command: "echo test" } };
  talk.prompt("run the tool");
  talk.answer(reply("msg-1", [{ type: "tool_use", id: call.id, name: call.name, input: call.input } as ContentBlock], "tool_use"), "request-1");
  talk.tool(call, "test");
  talk.answer(reply("msg-2", [text("done")]), "request-2");
  talk.end();
  await store.close();
  const entries = conversation(store.transcriptPath);
  const loaded = loadEntries(readTranscriptFile(store.transcriptPath), store.transcriptPath);

  expect(entries.map((row) => row["type"])).toEqual(["system", "user", "assistant", "user", "assistant", "system"]);
  entries.forEach((row, index) => expect(row["parentUuid"]).toBe(index === 0 ? null : (entries[index - 1]?.["uuid"] as string)));
  expect(entries[2]).toMatchObject({ requestId: "request-1", message: { id: "msg-1", type: "message" } });
  expect(entries[3]?.["sourceToolAssistantUUID"]).toBe(entries[2]?.["uuid"] as string);
  expect(loaded.messages).toEqual(talk.history);
  expect(loaded.turns.map((turn) => [turn.number, turn.message, turn.index, turn.endedAt !== null])).toEqual([[1, "run the tool", 0, true]]);
  expect(loaded.turnIds).toEqual([entries[1]?.["uuid"] as string]);
  expect(statSync(store.transcriptPath).mode & 0o777).toBe(0o600);
});

test("blocks added to a saved user message are appended as their own row and joined again on read", async () => {
  const store = await open();
  const talk = new Conversation(store);
  talk.prompt("first");
  const last = talk.history[0] as MessageParam;
  last.content = [text("first") as never, text("<task-notification>done</task-notification>") as never];
  store.sync(talk.history, talk.turns);
  await store.close();
  const entries = conversation(store.transcriptPath);
  const extension = entries.at(-1);

  expect(extension).toMatchObject({ type: "user", origin: "delivery", message: { content: [{ type: "text", text: "<task-notification>done</task-notification>" }] } });
  expect(extension?.["parentUuid"]).toBe(entries.at(-2)?.["uuid"] as string);
  expect(loadEntries(readTranscriptFile(store.transcriptPath), store.transcriptPath).messages).toEqual(talk.history);
});

test("a cut of the history moves the leaf back with a last-prompt row and the next turn continues from the kept turn", async () => {
  const store = await open();
  const talk = new Conversation(store);
  talk.prompt("first");
  talk.answer(reply("msg-1", [text("one")]), "request-1");
  talk.end();
  talk.prompt("second");
  talk.answer(reply("msg-2", [text("two")]), "request-2");
  talk.end();
  const keptLeaf = conversation(store.transcriptPath).filter((row) => row["subtype"] === "turn_duration")[0]?.["uuid"];
  talk.history.splice(2);
  talk.turns.splice(1);
  store.sync(talk.history, talk.turns);
  const cut = rows(store.transcriptPath).at(-1);
  talk.prompt("third");
  talk.answer(reply("msg-3", [text("three")]), "request-3");
  talk.end();
  await store.close();
  const third = conversation(store.transcriptPath).find((row) => row["type"] === "user" && (row["message"] as Row)["content"] === "third");
  const loaded = loadEntries(readTranscriptFile(store.transcriptPath), store.transcriptPath);

  expect(cut).toMatchObject({ type: "last-prompt", leafUuid: keptLeaf, explicit: true, reason: "rewind", lastPrompt: "first" });
  expect(third?.["parentUuid"]).toBe(keptLeaf as string);
  expect(loaded.messages.map((message) => message.content)).toEqual(["first", [{ type: "text", text: "one" }], "third", [{ type: "text", text: "three" }]]);
  expect(loaded.turns.map((turn) => turn.number)).toEqual([1, 2]);
});

test("a compaction appends a boundary without a parent and the summary chained to it, and the earlier turns lose their position", async () => {
  const store = await open();
  const talk = new Conversation(store);
  talk.prompt("first");
  const message = reply("msg-1", [text("one")]);
  talk.events.message?.(message, "request-1");
  talk.history.push({ role: "assistant", content: message.content.map(toParam) });
  talk.history.splice(0, talk.history.length, { role: "user", content: "Summary of the earlier conversation:\n\none" });
  talk.events.compacted?.(1234);
  talk.end();
  await store.close();
  const entries = conversation(store.transcriptPath);
  const assistant = entries.find((row) => row["type"] === "assistant");
  const boundary = entries.find((row) => row["subtype"] === "compact_boundary");
  const summary = entries.find((row) => row["isCompactSummary"] === true);
  const loaded = loadEntries(readTranscriptFile(store.transcriptPath), store.transcriptPath);
  const journal = readFileSync(join(store.dir, "events.jsonl"), "utf8");

  expect(assistant).toMatchObject({ requestId: "request-1", message: { id: "msg-1" } });
  expect(boundary).toMatchObject({ parentUuid: null, logicalParentUuid: assistant?.["uuid"], compactMetadata: { trigger: "auto", preTokens: 1234, messagesSummarized: 2 } });
  expect(summary?.["parentUuid"]).toBe(boundary?.["uuid"] as string);
  expect(entries.at(-1)).toMatchObject({ subtype: "turn_duration", parentUuid: summary?.["uuid"] });
  expect(loaded.messages).toEqual(talk.history);
  expect(loaded.turns.map((turn) => [turn.number, turn.index])).toEqual([[1, null]]);
  expect(journal).toContain('"history.turn.compacted"');
});

test("a partial last line left by an interrupted write is skipped on read and the next row starts on a new line", async () => {
  const store = await open();
  const talk = new Conversation(store);
  talk.prompt("first");
  talk.answer(reply("msg-1", [text("one")]), "request-1");
  talk.end();
  await store.close();
  const partial = '{"type":"user","uuid":"interrupted';
  appendFileSync(store.transcriptPath, partial);
  const before = readFileSync(store.transcriptPath, "utf8");
  const resumed = await resume(store.id);
  const again = new Conversation(resumed);
  again.prompt("second");
  again.answer(reply("msg-2", [text("two")]), "request-2");
  again.end();
  await resumed.close();
  const after = readFileSync(store.transcriptPath, "utf8");
  const loaded = loadEntries(parseTranscript(after), store.transcriptPath);

  expect(resumed.restored?.skippedLines).toBe(1);
  expect(after.startsWith(before + "\n{")).toBe(true);
  expect(parseTranscript(after).skippedLines).toBe(1);
  expect(loaded.messages).toEqual(again.history);
  expect(loaded.turns.map((turn) => turn.number)).toEqual([1, 2]);
});

test("a broken entry chain, an unknown history.json format and an unknown session are refused without creating a directory", async () => {
  const sessions = join(root, "sessions");
  const broken = join(sessions, "broken");
  mkdirSync(broken, { recursive: true });
  const base = { sessionId: "broken", timestamp: new Date().toISOString(), cwd: root, version: "1.1.0", isSidechain: false };
  const lines = [
    { type: "system", subtype: "session_start", uuid: "a", parentUuid: null, isMeta: true, transition: "new", model: "m", ...base },
    { type: "user", uuid: "b", parentUuid: "missing", message: { role: "user", content: "hello" }, ...base },
  ];
  writeFileSync(join(broken, "transcript.jsonl"), lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const legacy = join(sessions, "legacy");
  mkdirSync(legacy);
  writeFileSync(join(legacy, "history.json"), JSON.stringify({ version: 99, messages: [] }));

  expect(resume("broken")).rejects.toThrow("has a broken entry chain.");
  expect(resume("legacy")).rejects.toThrow("has an unsupported format.");
  expect(resume("11111111-2222-4333-8444-555555555555")).rejects.toThrow("No conversation found with session ID: 11111111-2222-4333-8444-555555555555");
  expect(resume("../escape")).rejects.toThrow("No conversation found with session ID: ../escape");
  expect(existsSync(join(sessions, "11111111-2222-4333-8444-555555555555"))).toBe(false);
});

test("the migration of history.json keeps the turns removed by a compaction before a compact boundary", () => {
  const history = {
    version: 1,
    model: "m",
    cwd: root,
    savedAt: "2026-11-19T10:00:00.000Z",
    messages: [
      { role: "user" as const, content: "Summary of the earlier conversation:\n\none" },
      { role: "user" as const, content: "second" },
      { role: "assistant" as const, content: "two" },
    ],
    turns: [
      { number: 1, message: "first", startedAt: 1, endedAt: 2, index: null },
      { number: 2, message: "second", startedAt: 3, endedAt: 4, index: 1 },
    ],
  };
  const entries: TranscriptEntry[] = migratedEntries(history, "s-1", root);
  const loaded = loadEntries({ entries, skippedLines: 0 }, "history.json");

  expect(loaded.messages).toEqual(history.messages);
  expect(loaded.turns.map((turn) => [turn.number, turn.message, turn.index])).toEqual([[1, "first", null], [2, "second", 1]]);
  expect(loaded.model).toBe("m");
  expect(entries.filter((entry) => entry.type === "system").map((entry) => (entry as { subtype: string }).subtype)).toEqual([
    "session_start",
    "turn_duration",
    "compact_boundary",
    "turn_duration",
  ]);
});

test("a history.json of version 2 with a title and chain metadata is migrated on resume and the title is kept", async () => {
  const dir = join(root, "sessions", "saved-v2");
  mkdirSync(dir, { recursive: true });
  const saved = {
    version: 2,
    sessionId: "saved-v2",
    model: "m2",
    cwd: root,
    savedAt: "2026-11-19T10:00:00.000Z",
    messages: [
      { role: "user", content: "question" },
      { role: "assistant", content: "answer" },
    ],
    entries: [
      { uuid: "msg-1", parentUuid: null, type: "user" },
      { uuid: "msg-2", parentUuid: "msg-1", type: "assistant" },
    ],
    compactBoundaries: [],
    identity: { kind: "session", id: "saved-v2", sessionKind: "root" },
    title: "Release notes",
    turns: [{ number: 1, message: "question", startedAt: 1, endedAt: 2, index: 0 }],
  };
  const legacy = join(dir, "history.json");
  writeFileSync(legacy, JSON.stringify(saved));
  const store = await resume("saved-v2");
  const restored = store.restored;
  await store.close();

  expect(restored?.messages).toEqual(saved.messages as MessageParam[]);
  expect(restored?.turns.map((turn) => [turn.number, turn.message, turn.index])).toEqual([[1, "question", 0]]);
  expect(restored?.model).toBe("m2");
  expect(restored?.title).toBe("Release notes");
  expect(readFileSync(legacy, "utf8")).toBe(JSON.stringify(saved));
  expect(rows(join(dir, "transcript.jsonl")).find((row) => row["type"] === "custom-title")).toMatchObject({ customTitle: "Release notes", source: "hook" });
});
