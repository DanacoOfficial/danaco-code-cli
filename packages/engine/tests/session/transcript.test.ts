// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/transcript.test.ts
// Responsibility:   Testy potoku sesji na zaślepce bramy: jądro sesji jako tożsamość sesji, tytuł z hooka, ścieżka transkryptu dla hooków, sesja bez zapisu, rozwidlenie po kompakcji, przywrócenie gałęzi rozmowy, przerwanie procesu w turze i zamknięcie sesji bez odtworzenia jej katalogu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import { conversationFor } from "@danaco-code-cli/engine/engine/conversation.ts";
import type { Engine } from "@danaco-code-cli/engine/engine/index.ts";
import { readEngineKeys } from "@danaco-code-cli/engine/engine/keys.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import type { HistoryState, SessionIdentityState } from "@danaco-code-cli/engine/core/history.ts";
import { openSessionStore } from "@danaco-code-cli/engine/session/store.ts";
import { loadEntries, readTranscriptFile } from "@danaco-code-cli/engine/session/transcript-reader.ts";
import type { SessionLaunch } from "@danaco-code-cli/engine/session/types.ts";
import { messageTexts, openSandbox, originKind, readJsonl, runCli, sessionIds, textReply, transcriptFile } from "./cli-runner.ts";
import type { Row, SessionSandbox } from "./cli-runner.ts";

let sandbox: SessionSandbox;

beforeEach(() => {
  sandbox = openSandbox();
});

afterEach(() => {
  sandbox.close();
});

function quietHooks(options: { title?: string; transcripts?: string[] } = {}): EngineHooks {
  const hooks = {
    delivered: async () => [],
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string, _signal: AbortSignal, callbacks?: { title?(text: string): void }) => {
      if (options.title !== undefined) callbacks?.title?.(options.title);
      return { blocked: false, content: text };
    },
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: (path: string) => void options.transcripts?.push(path),
  };
  return hooks as unknown as EngineHooks;
}

function engineFor(launch?: SessionLaunch, hooks: EngineHooks = quietHooks(), extra: Record<string, string> = {}): Promise<Engine> {
  return createEngine({
    env: { ...sandbox.env, ...extra },
    cwd: sandbox.cwd,
    permission: async () => ({ behavior: "allow" }),
    hooks,
    ...(launch === undefined ? {} : { launch }),
  });
}

async function talk(engine: Engine, text: string): Promise<void> {
  await engine.send(text, {}, new AbortController().signal, { follow: false });
  await engine.close("test finished");
}

function resumeOf(sessionId: string, fork = false): SessionLaunch {
  return { kind: "resume", target: { sessionId }, fork, persist: true };
}

function eventsOf(id: string): Row[] {
  return readJsonl(join(sandbox.sessionsRoot, id, "events.jsonl"));
}

test("the session kernel identifies a new session, records its turns in events.jsonl and is rebuilt from it on resume", async () => {
  const first = await engineFor();
  const id = first.session.id;
  await talk(first, "first question");
  await talk(await engineFor(resumeOf(id)), "second question");
  const events = eventsOf(id);
  const prompts = readJsonl(transcriptFile(sandbox, id)).filter((row) => originKind(row) === "human");
  const store = await openSessionStore(readEngineKeys(sandbox.env), resumeOf(id), { env: sandbox.env, cwd: sandbox.cwd, model: "m" });
  const identity = store.kernel.state<SessionIdentityState>("session");
  const history = store.kernel.state<HistoryState>("history");
  await store.close();

  expect(events.find((event) => event["type"] === "session.identified")?.["payload"]).toEqual({ id });
  expect(events.filter((event) => event["type"] === "history.turn.begun").map((event) => (event["payload"] as Row)["turnId"])).toEqual(prompts.map((row) => row["uuid"]));
  expect(events.filter((event) => event["type"] === "history.turn.ended")).toHaveLength(2);
  expect(events.filter((event) => event["type"] === "history.request.attached")).toHaveLength(2);
  expect(events.find((event) => event["type"] === "session.transitioned")?.["payload"]).toMatchObject({ kind: "resume", fromId: id, toId: id });
  expect(events.map((event) => event["seq"])).toEqual(events.map((_event, index) => index + 1));
  expect(store.kernel.invariants().ok).toBe(true);
  expect(identity.id).toBe(id);
  expect(history.turns.map((turn) => turn.turnId)).toEqual(store.restored?.turnIds ?? []);
  expect(history.turns.every((turn) => turn.endedSeq !== undefined)).toBe(true);
}, 60_000);

test("a session title from a hook is appended as a custom-title row and read back on resume", async () => {
  const engine = await engineFor(undefined, quietHooks({ title: "Tests of the session title" }));
  const id = engine.session.id;
  await talk(engine, "first question");
  const store = await openSessionStore(readEngineKeys(sandbox.env), resumeOf(id), { env: sandbox.env, cwd: sandbox.cwd, model: "m" });
  await store.close();

  expect(readJsonl(transcriptFile(sandbox, id)).find((row) => row["type"] === "custom-title")).toMatchObject({ customTitle: "Tests of the session title", source: "hook", sessionId: id });
  expect(store.restored?.title).toBe("Tests of the session title");
}, 60_000);

test("hooks are attached to the transcript.jsonl file of the session", async () => {
  const transcripts: string[] = [];
  const engine = await engineFor(undefined, quietHooks({ transcripts }));
  await talk(engine, "first question");

  expect(transcripts).toEqual([transcriptFile(sandbox, engine.session.id)]);
}, 60_000);

test("a session without persistence writes no session file, also when it continues a saved session", async () => {
  const engine = await engineFor({ kind: "new", persist: false });
  const tools = engine.session.dir;
  await talk(engine, "first question");

  expect(existsSync(sandbox.sessionsRoot)).toBe(false);
  expect(existsSync(tools)).toBe(false);
  expect(messageTexts(sandbox.gateway.bodies[0] ?? {})).toEqual(["user: first question"]);

  const saved = await engineFor();
  const id = saved.session.id;
  await talk(saved, "second question");
  const transcript = readFileSync(transcriptFile(sandbox, id), "utf8");
  const journal = readFileSync(join(sandbox.sessionsRoot, id, "events.jsonl"), "utf8");
  await talk(await engineFor({ kind: "resume", target: { sessionId: id }, fork: false, persist: false }), "third question");

  expect(messageTexts(sandbox.gateway.bodies.at(-1) ?? {})).toEqual(["user: second question", "assistant: reply 2", "user: third question"]);
  expect(readFileSync(transcriptFile(sandbox, id), "utf8")).toBe(transcript);
  expect(readFileSync(join(sandbox.sessionsRoot, id, "events.jsonl"), "utf8")).toBe(journal);
  expect(sessionIds(sandbox)).toEqual([id]);
}, 60_000);

test("the uuid chain stays whole after a compaction and after a fork, and the fork leaves the parent transcript unchanged", async () => {
  // Okno ze zmiennej i próg 8 tokenów: kompakcja przed żądaniem drugiej tury zachowuje ostatnią grupę rund.
  const compacting = { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "100000", DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT: "0.01" };
  const parent = await engineFor(undefined, quietHooks(), compacting);
  const parentId = parent.session.id;
  await talk(parent, "first question");
  const before = readFileSync(transcriptFile(sandbox, parentId), "utf8");
  const parentLoaded = loadEntries(readTranscriptFile(transcriptFile(sandbox, parentId)), transcriptFile(sandbox, parentId));
  const fork = await engineFor(resumeOf(parentId, true), quietHooks(), compacting);
  const forkId = fork.session.id;
  await talk(fork, "second question");
  const rows = readJsonl(transcriptFile(sandbox, forkId));
  const uuids = new Set(rows.map((row) => String(row["uuid"])));
  const loaded = loadEntries(readTranscriptFile(transcriptFile(sandbox, forkId)), transcriptFile(sandbox, forkId));
  const copies = rows.filter((row) => row["forkedFrom"] !== undefined);

  expect(readFileSync(transcriptFile(sandbox, parentId), "utf8")).toBe(before);
  expect(sessionIds(sandbox)).toEqual([parentId, forkId].sort());
  expect(rows[0]).toMatchObject({ subtype: "session_start", transition: "fork", sessionId: forkId, parentSessionId: parentId, parentLeafUuid: parentLoaded.leafUuid });
  expect(copies.length).toBeGreaterThan(0);
  for (const row of copies) expect(row).toMatchObject({ sessionId: forkId, forkedFrom: { sessionId: parentId, messageUuid: row["uuid"] } });
  expect(copies.some((row) => row["subtype"] === "session_start" || row["sessionKind"] !== undefined)).toBe(false);
  expect(copies[0]?.["parentUuid"]).toBe(rows[0]?.["uuid"] as string);
  for (const row of rows) if (typeof row["uuid"] === "string" && row["parentUuid"] !== null) expect(uuids.has(String(row["parentUuid"]))).toBe(true);
  expect(rows.some((row) => row["subtype"] === "compact_boundary" && row["parentUuid"] === null)).toBe(true);
  expect(loaded.turns.map((turn) => [turn.number, turn.index])).toEqual([[1, null], [2, 2]]);
  expect(messageTexts(sandbox.gateway.bodies.at(-1) ?? {}).slice(1)).toEqual(["assistant: reply 1", "user: second question"]);
  expect(eventsOf(forkId)[0]).toMatchObject({ type: "session.image", sessionId: forkId, payload: { parentSessionId: parentId } });
  expect(eventsOf(forkId).some((event) => event["type"] === "session.identified")).toBe(false);
}, 60_000);

test("restoring a branch moves the leaf with a last-prompt row of reason restore and keeps the turn history of the branch", async () => {
  const engine = await engineFor();
  const id = engine.session.id;
  const signal = new AbortController().signal;
  for (const text of ["one", "two", "three"]) await engine.send(text, {}, signal, { follow: false });
  const control = conversationFor(id);
  const cut = await control?.truncate(2);
  await engine.send("another two", {}, signal, { follow: false });
  const written = readJsonl(transcriptFile(sandbox, id)).length;
  const restored = await control?.restore(cut?.branch ?? "");
  const afterRestore = readJsonl(transcriptFile(sandbox, id));
  await engine.send("four", {}, signal, { follow: false });
  const history = engine.turns().map((turn) => turn.message);
  await engine.close("test finished");
  const store = await openSessionStore(readEngineKeys(sandbox.env), resumeOf(id), { env: sandbox.env, cwd: sandbox.cwd, model: "m" });
  const turnIds = store.kernel.state<HistoryState>("history").turns.map((turn) => turn.turnId);
  await store.close();
  const rows = readJsonl(transcriptFile(sandbox, id));
  const prompts = (text: string): Row[] => rows.filter((row) => originKind(row) === "human" && (row["message"] as Row)["content"] === text);

  expect(restored?.restored).toBe(true);
  expect(afterRestore.slice(written)).toEqual([expect.objectContaining({ type: "last-prompt", leafUuid: cut?.branch, reason: "restore", lastPrompt: "three" })]);
  expect(prompts("two")).toHaveLength(1);
  expect(prompts("three")).toHaveLength(1);
  expect(prompts("four")[0]).toMatchObject({ turn: 4, parentUuid: cut?.branch });
  expect(history).toEqual(["one", "two", "three", "four"]);
  expect(messageTexts(sandbox.gateway.bodies.at(-1) ?? {})).toEqual(["user: one", "assistant: reply 1", "user: two", "assistant: reply 2", "user: three", "assistant: reply 3", "user: four"]);
  expect(store.restored?.turnIds).toEqual(["one", "two", "three", "four"].map((text) => String(prompts(text)[0]?.["uuid"])));
  expect(turnIds).toEqual(store.restored?.turnIds ?? []);
}, 60_000);

test("a process killed during a turn leaves a transcript that is resumed with the rows written before the kill", async () => {
  let hold = true;
  const local = openSandbox((_body, index) => (hold && index === 2 ? new Promise(() => undefined) : textReply("reply " + String(index))));
  try {
    await runCli(local, ["-p", "first question"]);
    const id = sessionIds(local)[0] ?? "";
    const killed = await runCli(local, ["--resume", id, "-p", "second question"], { timeoutMs: 15_000 });
    hold = false;
    const rows = readJsonl(transcriptFile(local, id));
    const run = await runCli(local, ["--resume", id, "-p", "third question"]);

    expect(killed.code).not.toBe(0);
    expect(rows.at(-1)).toMatchObject({ type: "user", turn: 2, origin: { kind: "human" } });
    expect(run.code).toBe(0);
    expect(messageTexts(local.gateway.bodies.at(-1) ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: second question | third question"]);
  } finally {
    local.close();
  }
}, 60_000);

test("a closed session directory is not created again by a pending assessment of the supervising assistants", async () => {
  const engine = await engineFor(undefined, quietHooks(), { DANACO_CODE_CLI_TOOLS_SUB_ASSIST_GUARD_RETRY_DELAY_MS: "20" });
  const signal = new AbortController().signal;
  for (const text of ["first question", "second question"]) await engine.send(text, {}, signal, { follow: false });
  const dir = engine.session.dir;
  expect(existsSync(join(dir, "native"))).toBe(true);
  await engine.close("test finished");
  rmSync(sandbox.sessionsRoot, { recursive: true, force: true });
  await Bun.sleep(400);

  expect(existsSync(dir)).toBe(false);
  expect(existsSync(sandbox.sessionsRoot)).toBe(false);
}, 60_000);

test("the session binds its hooks with the SessionStart source startup, resume after --resume and clear after /clear", async () => {
  const sources: unknown[] = [];
  const hooks = { ...(quietHooks() as unknown as Record<string, unknown>), bind: (_session: unknown, source: unknown) => void sources.push(source) } as unknown as EngineHooks;
  const first = await engineFor(undefined, hooks);
  await talk(first, "first question");
  const resumed = await engineFor(resumeOf(first.session.id), hooks);
  const cleared = await engineFor(resumed.clearLaunch(), hooks);
  await resumed.close("test finished");
  await cleared.close("test finished");
  expect(sources).toEqual(["startup", "resume", "clear"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
