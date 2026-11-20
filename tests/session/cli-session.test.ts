// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy całościowe sesji Code CLI uruchamianego jako proces na zaślepce bramy: zapis rozmowy w katalogu
// sesji, wznowienie, rozwidlenie, przewijanie i polecenia sesji w trybie wydruku, usługi i terminala.
// Pozycje `test.todo` to kryteria odbioru zakresów wdrożenia; zakres zamienia swoje pozycje w testy.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { eventLines, eventText } from "../../src/hooks/danaco/control-base.ts";
import {
  fileMode,
  messageTexts,
  openSandbox,
  readJsonl,
  runCli,
  runService,
  runTerminal,
  screen,
  sessionDir,
  sessionIds,
  textReply,
  toolReply,
  transcriptFile,
  userRow,
} from "./cli-runner.ts";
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

/** Rodzaj wpisu rozmowy: typ, a dla wpisów `system` typ i podtyp. */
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
      expect(rows[1]).toMatchObject({ turn: 1, origin: "operator", message: { role: "user", content: "run the tool" } });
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

  test("an automatic compaction appends a compact_boundary row with a null parent and a summary row chained to it", async () => {
    await runCli(sandbox, ["-p", "first question"], { env: { DANACO_ENGINE_AUTO_COMPACT_TOKENS: "1" } });
    const id = sessionIds(sandbox)[0] ?? "";
    const rows = conversationRows(readJsonl(transcriptFile(sandbox, id)));
    const reply = rows.find((row) => row["type"] === "assistant");
    const boundary = rows.find((row) => row["subtype"] === "compact_boundary");
    const summary = rows.find((row) => row["isCompactSummary"] === true);
    const run = await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const resumed = messageTexts(sandbox.gateway.bodies.at(-1) ?? {});

    expect(boundary).toMatchObject({ parentUuid: null, logicalParentUuid: reply?.["uuid"], compactMetadata: { trigger: "auto", messagesSummarized: 2 } });
    expect(summary?.["parentUuid"]).toBe(boundary?.["uuid"] as string);
    expect(run.code).toBe(0);
    expect(resumed).toHaveLength(2);
    expect(resumed[0]).toStartWith("user: Summary of the earlier conversation:");
    expect(resumed[1]).toBe("user: second question");
  }, 60_000);

  test.todo("a session title from /rename or from a hook is appended as a custom-title row and read back on resume");

  test("the start of an Operator turn appends a file-history-snapshot row referring to the SessionCheckpoint point before the turn", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    await runCli(sandbox, ["--resume", id, "-p", "second question"]);
    const rows = readJsonl(transcriptFile(sandbox, id));
    const snapshots = rows.filter((row) => row["type"] === "file-history-snapshot");
    const prompts = rows.filter((row) => row["type"] === "user" && row["origin"] === "operator");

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
    expect(rows.filter((row) => row["origin"] === "operator").map((row) => row["turn"])).toEqual([1, 2]);
    expect(fileMode(transcriptFile(sandbox, id))).toBe(0o600);
  }, 60_000);

  test.todo("--no-session-persistence in print mode leaves no session directory and is refused outside print mode");

  test("hooks receive transcript_path of transcript.jsonl and read the last assistant text from it", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const event = { transcript_path: transcriptFile(sandbox, id) };

    expect(eventText(event, eventLines(event))).toBe("reply 1");
  }, 60_000);
});

describe("flags", () => {
  test.todo("--continue and -c resume the most recent session of the working directory");
  test.todo("--continue in a directory without sessions starts a new session in print mode and reports it in the terminal");
  test.todo("--resume without -p in a terminal opens the interactive session with the restored conversation");
  test.todo("--resume with an unknown identifier exits with code 1 and leaves no session directory");
  test.todo("--resume with a path to a transcript.jsonl file resumes that transcript");
  test.todo("--fork-session with --resume writes the continuation into a new session and leaves the parent transcript unchanged");
  test.todo("--session-id gives the new session the identifier and is refused for an identifier already in use");
  test.todo("--resume-session-at keeps the conversation up to the given entry and refuses an unknown entry");
  test.todo("--resume-drops-turn refuses a truncating resume that would discard entries of another turn");
});

describe("inSession", () => {
  test.todo("/resume <id> in the terminal and in service mode switches to the saved conversation and restores its model");
  test.todo("/fork copies the conversation into a new session and reports both identifiers");
  test.todo("/rewind restores the files to the checkpoint before the turn and cuts the conversation at the turn");
  test.todo("rewind_conversation in service mode cuts the conversation at the target message and returns the prefill text");
  test.todo("rewind_conversation stored for longer than 30 minutes or past expires_at is refused as expired");
  test.todo("resuming a turn interrupted after a tool call adds the interrupted call result and continues the turn");
  test.todo("resuming an interrupted turn older than the configured age does not continue it");
  test.todo("a permission prompt left unanswered when the process ended is withdrawn on resume and its call does not run");
});

describe("agents-identity", () => {
  test.todo("the session identity and the turn history are rebuilt from events.jsonl on resume by the session kernel");
  test.todo("a fork records the parent session in the events journal and in the first transcript rows");
  test.todo("an agent worker started with --session-id and resumed with --resume keeps one session identifier");
  test.todo("resuming a session held by a live process is refused unless --fork-session is given");
});
