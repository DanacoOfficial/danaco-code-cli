// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy całościowe sesji Code CLI uruchamianego jako proces na zaślepce bramy: zapis rozmowy w katalogu
// sesji, wznowienie, rozwidlenie, przewijanie i polecenia sesji w trybie wydruku, usługi i terminala.
// Pozycje `test.todo` to kryteria odbioru zakresów wdrożenia; zakres zamienia swoje pozycje w testy.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { messageTexts, openSandbox, runCli, runService, runTerminal, screen, sessionIds, userRow } from "./cli-runner.ts";
import type { SessionSandbox } from "./cli-runner.ts";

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

describe("transcript", () => {
  test.todo("every conversation message is appended to transcript.jsonl with uuid, parentUuid, sessionId, timestamp and cwd");
  test.todo("the transcript and the events journal of a session are created with mode 0600 in a directory with mode 0700");
  test.todo("a turn appends its rows without rewriting earlier lines, so a line masked in place stays masked");
  test.todo("an automatic compaction appends a compact_boundary row with a null parent and a summary row chained to it");
  test.todo("a session title from /rename or from a hook is appended as a custom-title row and read back on resume");
  test.todo("the start of an Operator turn appends a file-history-snapshot row referring to the SessionCheckpoint point before the turn");
  test.todo("a session saved in history.json is migrated into transcript.jsonl on its first resume and continues with the same messages");
  test.todo("--no-session-persistence in print mode leaves no session directory and is refused outside print mode");
  test.todo("hooks receive transcript_path of transcript.jsonl and read the last assistant text from it");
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
