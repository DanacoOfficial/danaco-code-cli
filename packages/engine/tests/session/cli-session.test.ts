// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/cli-session.test.ts
// Responsibility:   Testy całościowe sesji Code CLI uruchamianego jako proces na zaślepce bramy: zapis rozmowy w katalogu sesji, wznowienie, rozwidlenie, przewijanie i polecenia sesji w trybie wydruku, usługi i terminala. Pozycje `test.todo` to kryteria odbioru zakresów wdrożenia; zakres zamienia swoje pozycje w testy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { openJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { SessionKernel } from "@danaco-code-cli/engine/core/session-kernel.ts";
import { historyStore, sessionIdentityStore } from "@danaco-code-cli/engine/core/history.ts";
import type { HistoryState, SessionIdentityState } from "@danaco-code-cli/engine/core/history.ts";
import { IMAGE_EVENT, IMAGES_DIRECTORY, SessionImages } from "@danaco-code-cli/engine/session/images.ts";
import { LOCK_FILE } from "@danaco-code-cli/engine/session/lock.ts";
import { loadEntries, readTranscriptFile } from "@danaco-code-cli/engine/session/transcript-reader.ts";
import { AgentRun } from "@danaco-code-cli/engine/tools/agents/runner.ts";
import { AgentStore, readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/index.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { fileMode, messageTexts, openSandbox, originKind, readJsonl, runCli, runService, runTerminal, screen, sessionDir, sessionIds, textReply, toolReply, transcriptFile, userRow } from "./cli-runner.ts";
import type { Row, SessionSandbox } from "./cli-runner.ts";

let sandbox: SessionSandbox;

beforeEach(() => {
  sandbox = openSandbox();
});

afterEach(() => {
  sandbox.close();
});

describe("session runner", () => {
  test("print mode answers one message and creates one session directory", async () => {
    const run = await runCli(sandbox, ["-p", "first question"]);

    expect(run.code).toBe(0);
    expect(run.stdout.trim()).toBe("reply 1");
    expect(sessionIds(sandbox)).toHaveLength(1);
    expect(messageTexts(sandbox.gateway.bodies[0] ?? {})).toEqual(["user: first question"]);
  }, 60_000);

  test("resuming a session by its identifier in print mode continues the same conversation", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const run = await runCli(sandbox, ["--resume", id, "-p", "second question"]);

    expect(run.code).toBe(0);
    expect(run.stdout.trim()).toBe("reply 2");
    expect(sessionIds(sandbox)).toEqual([id]);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: second question"]);
  }, 60_000);

  test("service mode reports the session of the conversation in the init row and ends with a result", async () => {
    const run = await runService(sandbox, [], [userRow("hello")]);
    const init = run.rows.find((row) => row["type"] === "system" && row["subtype"] === "init");
    const result = run.rows.find((row) => row["type"] === "result");

    expect(run.code).toBe(0);
    expect(sessionIds(sandbox)).toEqual([String(init?.["session_id"])]);
    expect(result?.["is_error"]).toBe(false);
  }, 60_000);

  test("the terminal session shows its identifier, runs a turn and quits on /exit", async () => {
    const run = await runTerminal(sandbox, [], ["hello", "/exit"]);
    const text = screen(run.stdout);
    const id = sessionIds(sandbox)[0] ?? "";

    expect(run.code).toBe(0);
    expect(text).toContain("Session " + id);
    expect(text).toContain("reply 1");
  }, 60_000);
});

/** Funkcja dotyczy: rodzaj wpisu rozmowy: typ, a dla wpisów `system` typ i podtyp. */
function kindOf(row: Row): string {
  return row["type"] === "system" ? "system:" + String(row["subtype"]) : String(row["type"]);
}

function conversationRows(rows: readonly Row[]): Row[] {
  return rows.filter((row) => typeof row["uuid"] === "string");
}

describe("transcript", () => {
  test("every conversation message is appended to transcript.jsonl with uuid, parentUuid, sessionId, timestamp and cwd", async () => {
    const local = openSandbox((_body, index) => (index === 1 ? toolReply("call-1", "MissingTool", { value: 1 }) : textReply("reply " + String(index))));
    try {
      const run = await runCli(local, ["-p", "run the tool"]);
      const id = sessionIds(local)[0] ?? "";
      const rows = conversationRows(readJsonl(transcriptFile(local, id)));

      expect(run.code).toBe(0);
      expect(rows.map(kindOf)).toEqual(["system:session_start", "user", "assistant", "user", "assistant", "system:turn_duration"]);
      rows.forEach((row, index) => {
        expect(row["parentUuid"]).toBe(index === 0 ? null : (rows[index - 1]?.["uuid"] as string));
        expect(row["sessionId"]).toBe(id);
        expect(row["cwd"]).toBe(realpathSync(local.cwd));
        expect(String(row["timestamp"])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      });
      expect(rows[1]).toMatchObject({ turn: 1, origin: { kind: "human" }, message: { role: "user", content: "run the tool" } });
      expect(rows[2]).toMatchObject({ message: { id: "msg-1", type: "message", stop_reason: "tool_use" } });
      expect(String(rows[2]?.["requestId"])).not.toBe("");
      expect(rows[3]?.["sourceToolAssistantUUID"]).toBe(rows[2]?.["uuid"] as string);
      expect(rows[5]).toMatchObject({ turn: 1, end: "completed", messageCount: 4 });
    } finally {
      local.close();
    }
  }, 60_000);

  test("the transcript and the events journal of a session are created with mode 0600 in a directory with mode 0700", async () => {
    const run = await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";

    expect(run.code).toBe(0);
    expect(fileMode(transcriptFile(sandbox, id))).toBe(0o600);
    expect(fileMode(join(sessionDir(sandbox, id), "events.jsonl"))).toBe(0o600);
    expect(fileMode(sessionDir(sandbox, id))).toBe(0o700);
  }, 60_000);

  test("a turn appends its rows without rewriting earlier lines, so a line masked in place stays masked", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const path = transcriptFile(sandbox, id);
    const lines = readFileSync(path, "utf8").split("\n");
    const masked = "*".repeat((lines[1] ?? "").length);
    const descriptor = openSync(path, "r+");
    writeSync(descriptor, masked, (lines[0] ?? "").length + 1);
    closeSync(descriptor);
    const before = readFileSync(path, "utf8");
    const run = await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const after = readFileSync(path, "utf8");

    expect(run.code).toBe(0);
    expect(after.startsWith(before)).toBe(true);
    expect(after.split("\n")[1]).toBe(masked);
    expect(after.slice(before.length)).toContain('"second question"');
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: second question"]);
  }, 60_000);

  test("an automatic compaction appends a compact_boundary row with a null parent, the summary chained to it and the kept round group, and a resume reads from the boundary", async () => {
    // Okno ze zmiennej (źródło env) i próg 8 tokenów: kompakcja przed żądaniem drugiej tury zachowuje ostatnią grupę rund.
    const compacting = { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "100000", DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT: "0.01" };
    await runCli(sandbox, ["-p", "first question"], { env: compacting });
    const id = sessionIds(sandbox)[0] ?? "";
    const second = await runCli(sandbox, ["--resume", id, "-p", "second question"], { env: compacting });
    const rows = conversationRows(readJsonl(transcriptFile(sandbox, id)));
    const at = rows.findIndex((row) => row["subtype"] === "compact_boundary");
    const boundary = rows[at];
    const summary = rows.find((row) => row["isCompactSummary"] === true);
    const third = await runCli(sandbox, ["--resume", id, "-p", "third question"]);
    const resumed = messageTexts(sandbox.gateway.bodies.at(-1) ?? {});

    expect(second.code).toBe(0);
    expect(boundary).toMatchObject({ parentUuid: null, compactMetadata: { trigger: "auto", messagesSummarized: 1 } });
    expect(rows.slice(0, at).map((row) => row["uuid"])).toContain(boundary?.["logicalParentUuid"]);
    expect(summary?.["parentUuid"]).toBe(boundary?.["uuid"] as string);
    expect(third.code).toBe(0);
    expect(resumed[0]).toStartWith("user: This session is being continued from a previous conversation");
    expect(resumed.slice(1)).toEqual(["assistant: reply 1", "user: second question", "assistant: reply 3", "user: third question"]);
  }, 60_000);

  test("a session title from /rename or from a hook is appended as a custom-title row and read back on resume", async () => {
    const service = await runService(sandbox, [], [userRow("first question"), userRow("/rename Release notes")]);
    const id = sessionIds(sandbox)[0] ?? "";
    const path = transcriptFile(sandbox, id);
    const title = readJsonl(path).find((row) => row["type"] === "custom-title");
    const terminal = await runTerminal(sandbox, ["--resume", id], ["/exit"]);

    expect(service.code).toBe(0);
    expect(title).toMatchObject({ customTitle: "Release notes", source: "user", sessionId: id });
    expect(loadEntries(readTranscriptFile(path), path).title).toBe("Release notes");
    expect(terminal.code).toBe(0);
    expect(screen(terminal.stdout)).toContain(`Resumed session ${id} (Release notes).`);
  }, 60_000);

  test("the start of an Operator turn appends a file-history-snapshot row referring to the SessionCheckpoint point before the turn", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const rows = readJsonl(transcriptFile(sandbox, id));
    const snapshots = rows.filter((row) => row["type"] === "file-history-snapshot");
    const prompts = rows.filter((row) => row["type"] === "user" && originKind(row) === "human");

    expect(snapshots.map((row) => (row["snapshot"] as Row)["checkpointTurn"])).toEqual([0, 1]);
    expect(snapshots.map((row) => (row["snapshot"] as Row)["tool"])).toEqual(["SessionCheckpoint", "SessionCheckpoint"]);
    expect(snapshots.map((row) => row["messageId"])).toEqual(prompts.map((row) => row["uuid"]));
    for (const snapshot of snapshots) expect(rows[rows.indexOf(snapshot) + 1]?.["uuid"]).toBe(snapshot["messageId"] as string);
  }, 60_000);

  test("a session saved in history.json is migrated into transcript.jsonl on its first resume and continues with the same messages", async () => {
    const id = "641d546c-f7d9-4991-8d67-c6c6348f9cd2";
    const dir = sessionDir(sandbox, id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const messages = [{ role: "user", content: "old question" }, { role: "assistant", content: [{ type: "text", text: "old answer" }] }];
    const turns = [{ number: 1, message: "old question", startedAt: 1, endedAt: 2, index: 0 }];
    const legacy = JSON.stringify({ version: 1, sessionId: id, model: "danaco-haiku-4-5", cwd: sandbox.cwd, savedAt: "2026-11-19T10:00:00.000Z", messages, turns }) + "\n";
    writeFileSync(join(dir, "history.json"), legacy, { mode: 0o600 });
    const run = await runCli(sandbox, ["--resume", id, "-p", "new question"]);
    const rows = readJsonl(transcriptFile(sandbox, id));

    expect(run.code).toBe(0);
    expect(messageTexts(sandbox.gateway.bodies[0] ?? {})).toEqual(["user: old question", "assistant: old answer", "user: new question"]);
    expect(readFileSync(join(dir, "history.json"), "utf8")).toBe(legacy);
    expect(rows[0]).toMatchObject({ type: "system", subtype: "session_start", transition: "migrated", source: "history.json", timestamp: "2026-11-19T10:00:00.000Z" });
    expect(rows.filter((row) => originKind(row) === "human").map((row) => row["turn"])).toEqual([1, 2]);
    expect(fileMode(transcriptFile(sandbox, id))).toBe(0o600);
  }, 60_000);

  test("--no-session-persistence in print mode leaves no session directory and is refused outside print mode", async () => {
    const print = await runCli(sandbox, ["--no-session-persistence", "-p", "first question"]);
    const service = await runService(sandbox, ["--no-session-persistence"], [userRow("hello")]);
    const terminal = await runTerminal(sandbox, ["--no-session-persistence"], []);
    const init = service.rows.find((row) => row["type"] === "system" && row["subtype"] === "init");

    expect([print.code, service.code]).toEqual([0, 0]);
    expect(print.stdout.trim()).toBe("reply 1");
    expect(String(init?.["session_id"])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(sessionIds(sandbox)).toEqual([]);
    expect(readdirSync(sandbox.root).filter((name) => name.startsWith("danaco-code-session-"))).toEqual([]);
    expect(terminal.code).toBe(1);
    expect(screen(terminal.stdout)).toContain("Error: --no-session-persistence can only be used with --print mode.");
    expect(sandbox.gateway.bodies).toHaveLength(2);
  }, 60_000);

  test("hooks receive transcript_path of transcript.jsonl and read the last assistant text from it", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const event = { transcript_path: transcriptFile(sandbox, id) };

    const rows = readFileSync(event.transcript_path, "utf8").split("\n").filter((row) => row.trim() !== "").map((row) => JSON.parse(row) as { type?: string; message?: { content?: Array<{ type: string; text?: string }> } });
    const assistant = rows.filter((row) => row.type === "assistant").at(-1);
    expect((assistant?.message?.content ?? []).map((block) => block.text ?? "").join("")).toBe("reply 1");
  }, 60_000);
});

describe("flags", () => {
  const unknown = "12345678-1234-4234-8234-123456789012";
  const entryOf = (id: string, type: string, text: string): string => {
    const row = readJsonl(transcriptFile(sandbox, id)).find((entry) => entry["type"] === type && JSON.stringify(entry["message"]).includes(text));
    return String(row?.["uuid"]);
  };

  test("--continue and -c resume the most recent session of the working directory", async () => {
    await runCli(sandbox, ["-p", "first in work"]);
    await runCli(sandbox, ["-p", "second in work"]);
    await runCli(sandbox, ["-p", "third elsewhere"], { cwd: sandbox.home });
    const continued = await runCli(sandbox, ["--continue", "-p", "continued"]);
    const short = await runCli(sandbox, ["-c", "-p", "again"]);

    expect([continued.code, short.code]).toEqual([0, 0]);
    expect(sessionIds(sandbox)).toHaveLength(3);
    expect(messageTexts(sandbox.gateway.bodies[3] ?? {})).toEqual(["user: second in work", "assistant: reply 2", "user: continued"]);
    expect(messageTexts(sandbox.gateway.bodies[4] ?? {})).toEqual(["user: second in work", "assistant: reply 2", "user: continued", "assistant: reply 4", "user: again"]);
  }, 60_000);

  test("--continue in a directory without sessions starts a new session in print mode and reports it in the terminal", async () => {
    const terminal = await runTerminal(sandbox, ["--continue"], []);
    expect(terminal.code).toBe(1);
    expect(screen(terminal.stdout)).toContain("No conversation found to continue");
    expect(sessionIds(sandbox)).toEqual([]);

    const print = await runCli(sandbox, ["--continue", "-p", "hello"]);
    expect(print.code).toBe(0);
    expect(print.stdout.trim()).toBe("reply 1");
    expect(sessionIds(sandbox)).toHaveLength(1);
  }, 60_000);

  test("--resume without -p in a terminal opens the interactive session with the restored conversation", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const run = await runTerminal(sandbox, ["--resume", id], ["next question", "/exit"]);

    expect(run.code).toBe(0);
    expect(screen(run.stdout)).toContain("Session " + id);
    expect(sessionIds(sandbox)).toEqual([id]);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: next question"]);
  }, 60_000);

  test("--resume with an unknown identifier exits with code 1 and leaves no session directory", async () => {
    const print = await runCli(sandbox, ["--resume", unknown, "-p", "question"]);
    const terminal = await runTerminal(sandbox, ["--resume", unknown], []);
    const service = await runService(sandbox, ["--resume", unknown], [userRow("question")]);
    const result = service.rows.find((row) => row["type"] === "result");

    expect([print.code, terminal.code, service.code]).toEqual([1, 1, 1]);
    expect(print.stderr).toContain(`No conversation found with session ID: ${unknown}`);
    expect(screen(terminal.stdout)).toContain(`No conversation found with session ID: ${unknown}`);
    expect(result?.["is_error"]).toBe(true);
    expect(sessionIds(sandbox)).toEqual([]);
    expect(sandbox.gateway.bodies).toHaveLength(0);
  }, 60_000);

  test("--resume with a path to a transcript.jsonl file resumes that transcript", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const path = transcriptFile(sandbox, id);
    const before = readJsonl(path).length;
    const run = await runCli(sandbox, ["--resume", path, "-p", "second question"]);
    const after = readJsonl(path);

    expect(run.code).toBe(0);
    expect(sessionIds(sandbox)).toEqual([id]);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: second question"]);
    expect(after.length).toBeGreaterThan(before);
    expect(after.slice(before).some((row) => row["type"] === "assistant" && JSON.stringify(row["message"]).includes("reply 2"))).toBe(true);
  }, 60_000);

  test("--fork-session with --resume writes the continuation into a new session and leaves the parent transcript unchanged", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const parent = sessionIds(sandbox)[0] ?? "";
    const bytes = readFileSync(transcriptFile(sandbox, parent));
    const run = await runCli(sandbox, ["--resume", parent, "--fork-session", "-p", "forked question"]);
    const child = sessionIds(sandbox).find((id) => id !== parent) ?? "";
    const start = readJsonl(transcriptFile(sandbox, child))[0];

    expect(run.code).toBe(0);
    expect(sessionIds(sandbox)).toHaveLength(2);
    expect(readFileSync(transcriptFile(sandbox, parent)).equals(bytes)).toBe(true);
    expect(start?.["subtype"]).toBe("session_start");
    expect(start?.["transition"]).toBe("fork");
    expect(start?.["parentSessionId"]).toBe(parent);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: forked question"]);
  }, 60_000);

  test("--session-id gives the new session the identifier and is refused for an identifier already in use", async () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const first = await runService(sandbox, ["--session-id", id], [userRow("hello")]);
    const init = first.rows.find((row) => row["type"] === "system" && row["subtype"] === "init");
    const again = await runCli(sandbox, ["--session-id", id, "-p", "again"]);
    const invalid = await runCli(sandbox, ["--session-id", "not-a-uuid", "-p", "again"]);
    const resumed = await runCli(sandbox, ["--resume", id, "--session-id", unknown, "-p", "again"]);

    expect(first.code).toBe(0);
    expect(init?.["session_id"]).toBe(id);
    expect(sessionIds(sandbox)).toEqual([id]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain(`Error: Session ID ${id} is already in use.`);
    expect(invalid.stderr).toContain("Error: Invalid session ID. Must be a valid UUID.");
    expect(resumed.stderr).toContain("Error: --session-id can only be used with --continue or --resume if --fork-session is also specified.");
    expect(sandbox.gateway.bodies).toHaveLength(1);
  }, 60_000);

  test("--resume-session-at keeps the conversation up to the given entry and refuses an unknown entry", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const kept = entryOf(id, "assistant", "reply 1");
    const run = await runCli(sandbox, ["--resume", id, "--resume-session-at", kept, "-p", "third question"]);
    const missing = await runCli(sandbox, ["--resume", id, "--resume-session-at", unknown, "-p", "fourth question"]);

    expect(run.code).toBe(0);
    expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: third question"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain(`No message found with message.uuid of: ${unknown}`);
    expect(sandbox.gateway.bodies).toHaveLength(3);
  }, 60_000);

  test("--resume-drops-turn refuses a truncating resume that would discard entries of another turn", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const prompt = readJsonl(transcriptFile(sandbox, id)).find((row) => row["type"] === "user" && JSON.stringify(row["message"]).includes("second question"));
    const kept = String(prompt?.["parentUuid"]);
    const firstTurn = entryOf(id, "user", "first question");
    const secondTurn = String(prompt?.["uuid"]);
    const at = ["--resume", id, "--resume-session-at", kept];
    const refused = await runCli(sandbox, [...at, "--resume-drops-turn", firstTurn, "-p", "third question"]);
    const accepted = await runCli(sandbox, [...at, "--resume-drops-turn", secondTurn, "-p", "third question"]);

    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain(
      `Resume rejected by --resume-drops-turn: resuming at ${kept} would discard entries not attributable to turn ${firstTurn}: range does not start with the declared turn prompt`,
    );
    expect(accepted.code).toBe(0);
    expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: third question"]);
  }, 60_000);
});

describe("inSession", () => {
  const CONTINUE = "Continue from where you left off.";
  const INTERRUPTED = "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]";
  const EXPIRED_APPROVAL = "[Tool call not completed: an approval request expired with no answer";
  const U1 = "aaaaaaaa-0000-4000-8000-000000000001";
  const U2 = "aaaaaaaa-0000-4000-8000-000000000002";
  const U3 = "aaaaaaaa-0000-4000-8000-000000000003";

  /** Transkrypt sesji zapisany wprost: wpisy rozmowy dostają łańcuch `uuid`/`parentUuid`, metadane tylko sesję i czas. */
  function writeTranscript(id: string, rows: readonly Row[], timestamp: string): void {
    const dir = sessionDir(sandbox, id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let parent: string | null = null;
    const lines = rows.map((row) => {
      if (!["user", "assistant", "system"].includes(String(row["type"]))) return { ...row, sessionId: id, timestamp };
      const uuid = randomUUID();
      const entry = { uuid, parentUuid: parent, sessionId: id, timestamp, cwd: sandbox.cwd, version: "1.1.0", isSidechain: false, ...row };
      parent = uuid;
      return entry;
    });
    writeFileSync(join(dir, "transcript.jsonl"), lines.map((line) => JSON.stringify(line) + "\n").join(""), { mode: 0o600 });
  }

  /** Funkcja dotyczy: pierwsza tura przerwana po wywołaniu narzędzia: wpis `assistant` z `tool_use` bez wyniku i bez `turn_duration`. */
  function interruptedSession(id: string, tool: Row, extra: readonly Row[], timestamp: string): void {
    const start = { type: "system", subtype: "session_start", isMeta: true, transition: "new", entrypoint: "print", sessionKind: "interactive", model: "danaco-haiku-4-5" };
    const prompt = { type: "user", turn: 1, origin: { kind: "human" }, message: { role: "user", content: "run the tool" } };
    const usage = { input_tokens: 1, output_tokens: 1 };
    const call = { type: "assistant", requestId: "request-0", message: { id: "msg-0", type: "message", role: "assistant", model: "m", content: [{ type: "tool_use", ...tool }], stop_reason: "tool_use", stop_sequence: null, usage } };
    writeTranscript(id, [start, prompt, call, ...extra], timestamp);
  }

  function toolResults(body: Row): Row[] {
    const messages = (body["messages"] ?? []) as Array<{ content: string | Row[] }>;
    return messages.flatMap((message) => (typeof message.content === "string" ? [] : message.content.filter((block) => block["type"] === "tool_result")));
  }

  function controlRequest(requestId: string, request: Row): Row {
    return { type: "control_request", request_id: requestId, request };
  }

  function responseOf(rows: readonly Row[], requestId: string): Row | undefined {
    const row = rows.find((item) => item["type"] === "control_response" && (item["response"] as Row)["request_id"] === requestId);
    return row?.["response"] as Row | undefined;
  }

  function transcriptOf(id: string): Row[] {
    return readJsonl(transcriptFile(sandbox, id));
  }

  test("/resume <id> in the terminal and in service mode switches to the saved conversation and restores its model", async () => {
    await runCli(sandbox, ["--model", "danaco-sonnet-4-5", "-p", "first question"]);
    const saved = sessionIds(sandbox)[0] ?? "";
    const terminal = await runTerminal(sandbox, [], ["/resume " + saved, "second question", "/exit"]);
    const body = sandbox.gateway.bodies[1] ?? {};

    expect(terminal.code).toBe(0);
    expect(screen(terminal.stdout)).toContain("Resumed session " + saved);
    expect(body["model"]).toBe("danaco-sonnet-4-5");
    expect(messageTexts(body)).toEqual(["user: first question", "assistant: reply 1", "user: second question"]);

    const service = await runService(sandbox, [], [userRow("/resume " + saved), userRow("third question")]);
    const inits = service.rows.filter((row) => row["type"] === "system" && row["subtype"] === "init");

    expect(service.code).toBe(0);
    expect(inits).toHaveLength(3);
    expect(inits[0]?.["session_id"]).not.toBe(saved);
    expect(inits.slice(1).map((row) => row["session_id"])).toEqual([saved, saved]);
    expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: second question", "assistant: reply 2", "user: third question"]);
    expect(sandbox.gateway.bodies[2]?.["model"]).toBe("danaco-sonnet-4-5");
  }, 120_000);

  test("/clear in the terminal and in service mode opens a new session with the cleared one as parent and an empty conversation", async () => {
    const clearedPair = (ids: readonly string[]): { parent: string; cleared: string } => {
      const cleared = ids.find((id) => transcriptOf(id)[0]?.["transition"] === "clear") ?? "";
      return { parent: ids.find((id) => id !== cleared) ?? "", cleared };
    };
    const terminal = await runTerminal(sandbox, [], ["before the clear", "/clear", "after the clear", "/exit"]);
    const first = clearedPair(sessionIds(sandbox));
    const transitioned = readJsonl(join(sessionDir(sandbox, first.cleared), "events.jsonl")).find((row) => row["type"] === "session.transitioned");

    expect(terminal.code).toBe(0);
    expect(sessionIds(sandbox)).toHaveLength(2);
    expect(transcriptOf(first.cleared)[0]).toMatchObject({ type: "system", subtype: "session_start", transition: "clear", parentSessionId: first.parent });
    expect(transitioned?.["payload"]).toMatchObject({ kind: "clear", fromId: first.parent, toId: first.cleared, setCurrentAsParent: true });
    expect(messageTexts(sandbox.gateway.bodies.at(-1) ?? {})).toEqual(["user: after the clear"]);
    expect(transcriptOf(first.parent).some((row) => (row["message"] as Row | undefined)?.["content"] === "after the clear")).toBe(false);

    const before = sessionIds(sandbox);
    const service = await runService(sandbox, [], [userRow("service before"), userRow("/clear"), userRow("service after")]);
    const second = clearedPair(sessionIds(sandbox).filter((id) => !before.includes(id)));
    const inits = [...new Set(service.rows.filter((row) => row["type"] === "system" && row["subtype"] === "init").map((row) => row["session_id"]))];

    expect(service.code).toBe(0);
    expect(inits).toEqual([second.parent, second.cleared]);
    expect(transcriptOf(second.cleared)[0]).toMatchObject({ transition: "clear", parentSessionId: second.parent });
    expect(messageTexts(sandbox.gateway.bodies.at(-1) ?? {})).toEqual(["user: service after"]);
  }, 120_000);

  test("/fork copies the conversation into a new session and reports both identifiers", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const source = sessionIds(sandbox)[0] ?? "";
    const service = await runService(sandbox, ["--resume", source], [userRow("/fork"), userRow("after the fork")]);
    const output = service.rows.find((row) => row["subtype"] === "local_command_output");
    const forked = sessionIds(sandbox).find((id) => id !== source) ?? "";

    expect(service.code).toBe(0);
    expect(output?.["content"]).toBe("Forked conversation into session " + forked + ". Resume it with: /resume " + forked);
    expect(sessionIds(sandbox)).toHaveLength(2);
    expect(transcriptOf(forked)[0]).toMatchObject({ type: "system", subtype: "session_start", transition: "fork", parentSessionId: source });
    expect(transcriptOf(source).some((row) => row["type"] === "user" && (row["message"] as Row)["content"] === "after the fork")).toBe(true);
    expect(transcriptOf(forked).some((row) => row["type"] === "user" && (row["message"] as Row)["content"] === "after the fork")).toBe(false);
  }, 120_000);

  test("/rewind restores the files to the checkpoint before the turn and cuts the conversation at the turn", async () => {
    sandbox.close();
    sandbox = openSandbox((_body, index) => {
      if (index === 2) writeFileSync(join(sandbox.cwd, "notes.txt"), "changed in turn 2\n");
      return textReply("reply " + String(index));
    });
    writeFileSync(join(sandbox.cwd, "notes.txt"), "original\n");
    const run = await runTerminal(sandbox, [], ["first question", "second question", "/rewind 2", "y", "\u0015third question", "/exit"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const text = screen(run.stdout);

    expect(run.code).toBe(0);
    expect(text).toContain("Rewind to turn 2? [y/N]");
    expect(text).toContain("> second question");
    expect(readFileSync(join(sandbox.cwd, "notes.txt"), "utf8")).toBe("original\n");
    expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: third question"]);
    expect(transcriptOf(id).some((row) => row["type"] === "last-prompt" && row["reason"] === "rewind")).toBe(true);
  }, 120_000);

  test("rewind_conversation in service mode cuts the conversation at the target message and returns the prefill text", async () => {
    const rows = [userRow("first question", U1), userRow("second question", U2), controlRequest("rw-1", { subtype: "rewind_conversation", target_message_uuid: U2 }), userRow("third question", U3)];
    const run = await runService(sandbox, [], rows);
    const id = sessionIds(sandbox)[0] ?? "";
    const reply = transcriptOf(id).find((row) => row["type"] === "assistant");

    expect(run.code).toBe(0);
    expect(responseOf(run.rows, "rw-1")).toMatchObject({ subtype: "success", response: { rewound: true, prefillText: "second question", precedingAssistantUuid: reply?.["uuid"] } });
    expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: third question"]);
    expect(transcriptOf(id).some((row) => row["type"] === "last-prompt" && row["reason"] === "rewind")).toBe(true);
  }, 120_000);

  test("rewind_conversation stored for longer than 30 minutes or past expires_at is refused as expired", async () => {
    const late = controlRequest("rw-late", { subtype: "rewind_conversation", target_message_uuid: U1, expires_at: "2020-01-01T00:00:00Z" });
    const first = await runService(sandbox, [], [userRow("first question", U1), late]);
    const waiting = controlRequest("rw-wait", { subtype: "rewind_conversation", target_message_uuid: U1 });
    const second = await runService(sandbox, [], [userRow("first question", U1), userRow("second question", U2), waiting], { env: { DANACO_CODE_CLI_ENGINE_REWIND_REQUEST_MAX_AGE_MS: "1" } });
    const expired = { rewound: false, prefillText: null, precedingAssistantUuid: null, error: "expired", reason: "expired" };

    expect(responseOf(first.rows, "rw-late")).toMatchObject({ subtype: "success", response: expired });
    expect(responseOf(second.rows, "rw-wait")).toMatchObject({ subtype: "success", response: expired });
  }, 120_000);

  test("resuming a turn interrupted after a tool call adds the interrupted call result and continues the turn with --reply-on-resume", async () => {
    const id = randomUUID();
    interruptedSession(id, { id: "toolu_lost", name: "Read", input: { file_path: join(sandbox.cwd, "a.txt") } }, [], new Date().toISOString());
    const run = await runService(sandbox, ["--resume", id, "--reply-on-resume"], []);
    const body = sandbox.gateway.bodies[0] ?? {};
    const resumed = transcriptOf(id).find((row) => row["subtype"] === "session_resumed");

    expect(run.code).toBe(0);
    expect(toolResults(body)).toEqual([{ type: "tool_result", tool_use_id: "toolu_lost", content: INTERRUPTED, is_error: true }]);
    expect(messageTexts(body).at(-1)).toBe("user: tool_result | " + CONTINUE);
    expect(resumed).toMatchObject({ interruption: "interrupted_turn", tail: "unresolved_call", stale: false, continued: true });
  }, 120_000);

  test("without --reply-on-resume an interrupted turn starts no request and its continuation joins the first message of the Operator", async () => {
    const id = randomUUID();
    interruptedSession(id, { id: "toolu_wait", name: "Read", input: { file_path: join(sandbox.cwd, "a.txt") } }, [], new Date().toISOString());
    const idle = await runService(sandbox, ["--resume", id], []);
    expect(idle.code).toBe(0);
    expect(sandbox.gateway.bodies).toHaveLength(0);

    const asked = await runService(sandbox, ["--resume", id], [userRow("next question")]);
    const body = sandbox.gateway.bodies[0] ?? {};
    expect(asked.code).toBe(0);
    expect(sandbox.gateway.bodies).toHaveLength(1);
    expect(messageTexts(body).at(-1)).toBe("user: tool_result | " + CONTINUE + " | next question");
  }, 120_000);

  test("DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN continues an interrupted turn on resume like --reply-on-resume", async () => {
    const id = randomUUID();
    interruptedSession(id, { id: "toolu_env", name: "Read", input: { file_path: join(sandbox.cwd, "a.txt") } }, [], new Date().toISOString());
    const run = await runService(sandbox, ["--resume", id], [], { env: { DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN: "true" } });

    expect(run.code).toBe(0);
    expect(sandbox.gateway.bodies).toHaveLength(1);
    expect(messageTexts(sandbox.gateway.bodies[0] ?? {}).at(-1)).toBe("user: tool_result | " + CONTINUE);
  }, 120_000);

  test("resuming an interrupted turn older than the configured age does not continue it", async () => {
    const id = randomUUID();
    interruptedSession(id, { id: "toolu_old", name: "Read", input: { file_path: join(sandbox.cwd, "a.txt") } }, [], "2026-01-01T00:00:00.000Z");
    const run = await runService(sandbox, ["--resume", id], [userRow("next question")], { env: { DANACO_CODE_CLI_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS: "1" } });
    const texts = messageTexts(sandbox.gateway.bodies[0] ?? {});

    expect(run.code).toBe(0);
    expect(sandbox.gateway.bodies).toHaveLength(1);
    expect(texts.join("\n")).not.toContain(CONTINUE);
    expect(texts.slice(-2)).toEqual(["user: tool_result", "user: next question"]);
    expect(transcriptOf(id).find((row) => row["subtype"] === "session_resumed")).toMatchObject({ interruption: "interrupted_turn", stale: true, continued: false });
  }, 120_000);

  test("a permission prompt left unanswered when the process ended is withdrawn on resume and its call does not run", async () => {
    const id = randomUUID();
    const marker = join(sandbox.cwd, "ran.txt");
    const asked = { type: "permission-request", requestId: "req-stale", toolUseId: "toolu_stale", tool: "Bash", state: "asked" };
    interruptedSession(id, { id: "toolu_stale", name: "Bash", input: { command: "touch " + marker } }, [asked], new Date().toISOString());
    const run = await runService(sandbox, ["--resume", id, "--reply-on-resume"], []);
    const init = run.rows.findIndex((row) => row["subtype"] === "init");
    const cancel = run.rows.findIndex((row) => row["type"] === "control_cancel_request");

    expect(run.code).toBe(0);
    expect(run.rows[cancel]).toEqual({ type: "control_cancel_request", request_id: "req-stale" });
    expect(cancel).toBeGreaterThan(init);
    expect(String(toolResults(sandbox.gateway.bodies[0] ?? {})[0]?.["content"])).toStartWith(EXPIRED_APPROVAL);
    expect(existsSync(marker)).toBe(false);
    expect(transcriptOf(id).some((row) => row["type"] === "permission-request" && row["state"] === "withdrawn")).toBe(true);
  }, 120_000);
});

describe("agents-identity", () => {
  const config = resolveCoreConfig({});

  /** Funkcja dotyczy: jądro sesji odtworzone z dziennika `events.jsonl`, a przy `fromImage` z najnowszego obrazu i zdarzeń po nim. */
  async function rebuilt(id: string, fromImage: boolean): Promise<{ kernel: SessionKernel; imageSeq: number | undefined }> {
    const journal = openJournal("jsonl", join(sessionDir(sandbox, id), "events.jsonl"));
    await journal.load();
    const kernel = new SessionKernel(id, new EventBus(journal, new VirtualClock("wall", systemClock), "block", 100), config);
    kernel.register(sessionIdentityStore);
    kernel.register(historyStore);
    const images = new SessionImages(sandbox.sessionsRoot, config);
    const image = fromImage ? images.latest(id) : undefined;
    if (image !== undefined) kernel.restore(image, images.store);
    kernel.replay(journal.replay((image?.seq ?? 0) + 1));
    return { kernel, imageSeq: image?.seq };
  }

  const identityOf = (kernel: SessionKernel): SessionIdentityState => kernel.state<SessionIdentityState>(sessionIdentityStore.id);
  const turnIdsOf = (kernel: SessionKernel): string[] => kernel.state<HistoryState>(historyStore.id).turns.map((turn) => turn.turnId);
  const promptIds = (id: string): string[] => readJsonl(transcriptFile(sandbox, id)).filter((row) => originKind(row) === "human").map((row) => String(row["uuid"]));

  test("the session identity and the turn history are rebuilt from events.jsonl on resume by the session kernel", async () => {
    const env = { DANACO_CODE_CLI_SNAPSHOT_EVERY_N_TURNS: "1" };
    await runCli(sandbox, ["-p", "first question"], { env });
    const id = sessionIds(sandbox)[0] ?? "";
    const closed = await rebuilt(id, false);
    const run = await runCli(sandbox, ["--resume", id, "-p", "second question"], { env });
    const full = await rebuilt(id, false);
    const fromImage = await rebuilt(id, true);
    const events = readJsonl(join(sessionDir(sandbox, id), "events.jsonl"));
    const transitioned = events.find((row) => row["type"] === "session.transitioned");

    expect(run.code).toBe(0);
    expect(identityOf(closed.kernel).id).toBe(id);
    expect(turnIdsOf(closed.kernel)).toEqual(promptIds(id).slice(0, 1));
    expect(turnIdsOf(full.kernel)).toEqual(promptIds(id));
    expect(closed.kernel.state<HistoryState>(historyStore.id).turns).toEqual(full.kernel.state<HistoryState>(historyStore.id).turns.slice(0, 1));
    expect(transitioned?.["payload"]).toMatchObject({ kind: "resume", fromId: id, toId: id });
    expect(fromImage.imageSeq).toBeGreaterThan(0);
    expect(existsSync(join(sessionDir(sandbox, id), IMAGES_DIRECTORY))).toBe(true);
    expect(identityOf(fromImage.kernel)).toEqual(identityOf(full.kernel));
    expect(turnIdsOf(fromImage.kernel)).toEqual(turnIdsOf(full.kernel));
    expect(full.kernel.invariants().ok).toBe(true);
  }, 120_000);

  test("a fork records the parent session in the events journal and in the first transcript rows", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const parent = sessionIds(sandbox)[0] ?? "";
    const forked = await runCli(sandbox, ["--resume", parent, "--fork-session", "-p", "forked question"]);
    const child = sessionIds(sandbox).find((id) => id !== parent) ?? "";
    const first = readJsonl(join(sessionDir(sandbox, child), "events.jsonl"))[0];
    const afterFork = await rebuilt(child, true);
    const resumed = await runCli(sandbox, ["--resume", child, "-p", "after the fork"]);
    const afterResume = await rebuilt(child, true);

    expect([forked.code, resumed.code]).toEqual([0, 0]);
    expect(first).toMatchObject({ type: IMAGE_EVENT, sessionId: child, payload: { parentSessionId: parent } });
    expect(identityOf(afterFork.kernel)).toMatchObject({ id: child, kind: "fork", parentId: parent });
    expect(identityOf(afterResume.kernel)).toMatchObject({ id: child, kind: "fork", parentId: parent });
    expect(readJsonl(transcriptFile(sandbox, child))[0]).toMatchObject({ subtype: "session_start", transition: "fork", parentSessionId: parent });
  }, 120_000);

  test("an agent worker started with --session-id and resumed with --resume keeps one session identifier", async () => {
    const parent = randomUUID();
    const env = { ...sandbox.env, USER: "tester", DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(sandbox.root, "agents", "{user}") };
    const store = new AgentStore(readAgentsSettings(env), parent, "tester");
    const record: AgentRecord = {
      number: 1, id: randomUUID(), session: parent, type: "ogolny", model: "", description: "task", task: "task", state: "starting",
      startedAt: new Date().toISOString(), endedAt: null, systemAccount: "tester", modelAccount: null, workingDirectory: "",
      lastStep: "", result: "", error: "", turns: 0, runnerPid: null, processPid: null, role: "", roleName: "", effort: "",
      maxTurns: 0, budgetUsd: 0, writeScope: [], worktree: false, totalCostUsd: 0, notify: "finish", resumes: 0, cliSession: "",
      cliSessionCreated: false, channelKey: "channel", lastRequest: null,
    };
    store.save(record);
    const agent = new AgentRun(store, record, readAgentsSettings(env), systemClock, env);
    const work = async (text: string): Promise<number> => {
      const args = agent.record.cliSessionCreated ? ["--resume", agent.record.cliSession] : ["--session-id", agent.record.id];
      const run = await runService(sandbox, args, [userRow(text)], { env: agent.cliEnvironment() });
      for (const row of run.rows) agent.handleLine(JSON.stringify(row));
      return run.code;
    };
    const codes = [await work("first task"), await work("second task")];
    const rows = readJsonl(transcriptFile(sandbox, record.id));

    expect(codes).toEqual([0, 0]);
    expect(sessionIds(sandbox)).toEqual([record.id]);
    expect(agent.record.cliSession).toBe(record.id);
    expect(rows.filter((row) => originKind(row) === "human").map((row) => row["turn"])).toEqual([1, 2]);
    expect(rows[0]).toMatchObject({ subtype: "session_start", sessionKind: "bg", parentSessionId: parent });
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first task", "assistant: reply 1", "user: second task"]);
  }, 120_000);

  test("resuming a session held by a live process is refused unless --fork-session is given", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const lock = { pid: process.pid, startedAt: new Date().toISOString(), hostname: hostname(), sessionId: id };
    writeFileSync(join(sessionDir(sandbox, id), LOCK_FILE), JSON.stringify(lock) + "\n", { mode: 0o600 });
    const refused = await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const forked = await runCli(sandbox, ["--resume", id, "--fork-session", "-p", "forked question"]);

    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain(`Error: Session ${id} is open in process ${process.pid}.`);
    expect(forked.code).toBe(0);
    expect(sessionIds(sandbox)).toHaveLength(2);
    expect(sandbox.gateway.bodies).toHaveLength(2);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: forked question"]);
  }, 120_000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
