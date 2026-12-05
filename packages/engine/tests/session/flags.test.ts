// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/flags.test.ts
// Responsibility:   Testy flag sesji: wybór sesji do kontynuacji, wyszukanie sesji po identyfikatorze, ścieżce i tytule, kontrole flag z komunikatami pierwowzoru oraz flagi sesji procesu `cli.ts` na zaślepce bramy, także w pytaniu pobocznym, w trybie usługi i w połączeniach flag.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { parseCliArguments } from "@danaco-code-cli/engine/service/cli-args.ts";
import { sideQuestionAnswer, sideQuestionArguments } from "@danaco-code-cli/engine/service/side-question.ts";
import { messageTexts, openSandbox, runCli, runService, runTerminal, screen, sessionIds, transcriptFile, userRow } from "./cli-runner.ts";
import type { SessionSandbox } from "./cli-runner.ts";
import { NOTHING_TO_RESUME, sessionLaunchFrom } from "@danaco-code-cli/engine/session/launch.ts";
import type { LaunchPlan } from "@danaco-code-cli/engine/session/launch.ts";
import { latestSession, readSession, sessionsOfDirectory } from "@danaco-code-cli/engine/session/locate.ts";
import type { SessionPlace } from "@danaco-code-cli/engine/session/locate.ts";

type Row = Record<string, unknown>;

const ID_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ID_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ID_C = "cccccccc-0000-4000-8000-000000000003";
const ID_D = "dddddddd-0000-4000-8000-000000000004";
const ID_E = "eeeeeeee-0000-4000-8000-000000000005";
const ID_F = "ffffffff-0000-4000-8000-000000000006";
const UNKNOWN = "12345678-1234-4234-8234-123456789012";

let root: string;
let place: SessionPlace;
let work: string;
let other: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-flags-"));
  work = join(root, "work");
  other = join(root, "other");
  for (const directory of [work, other]) mkdirSync(directory, { recursive: true });
  place = { root: join(root, "sessions"), transcriptFile: "transcript.jsonl" };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

interface Conversation {
  cwd: string;
  at: string;
  kind?: string;
  title?: string;
  prompt?: string | null;
}

function rows(id: string, conversation: Conversation): Row[] {
  const start = { type: "system", subtype: "session_start", uuid: `${id.slice(0, 8)}-1111-4111-8111-000000000000`, parentUuid: null, sessionId: id, timestamp: conversation.at, cwd: conversation.cwd, sessionKind: conversation.kind ?? "interactive" };
  const title = conversation.title === undefined ? [] : [{ type: "custom-title", customTitle: conversation.title, sessionId: id, timestamp: conversation.at }];
  if (conversation.prompt === null) return [start, ...title];
  const prompt = { type: "user", uuid: `${id.slice(0, 8)}-2222-4222-8222-000000000000`, parentUuid: start.uuid, sessionId: id, timestamp: conversation.at, origin: { kind: "human" }, turn: 1, message: { role: "user", content: conversation.prompt ?? "question  of\nthe session" } };
  return [start, ...title, prompt];
}

function writeSession(id: string, conversation: Conversation): string {
  const dir = join(place.root, id);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, place.transcriptFile);
  writeFileSync(path, rows(id, conversation).map((row) => `${JSON.stringify(row)}\n`).join(""));
  return path;
}

function plan(argv: string[], terminal = false, print = !terminal): LaunchPlan {
  return sessionLaunchFrom(parseCliArguments(argv), { terminal, print, cwd: work, place });
}

function refusal(argv: string[], terminal = false, print = !terminal): string | undefined {
  const result = plan(argv, terminal, print);
  return result.kind === "refuse" ? result.message : undefined;
}

describe("locating sessions", () => {
  test("the session to continue is the most recent interactive session of the working directory without a live lock", () => {
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z" });
    writeSession(ID_B, { cwd: work, at: "2026-11-20T02:00:00.000Z" });
    writeSession(ID_C, { cwd: other, at: "2026-11-20T05:00:00.000Z" });
    writeSession(ID_D, { cwd: work, at: "2026-11-20T05:00:00.000Z", kind: "bg" });
    writeSession(ID_E, { cwd: work, at: "2026-11-20T05:00:00.000Z", prompt: null });
    writeSession(ID_F, { cwd: work, at: "2026-11-20T04:00:00.000Z" });
    writeFileSync(join(place.root, ID_F, "session.lock"), JSON.stringify({ pid: process.ppid, startedAt: "2026-11-20T04:00:00.000Z", hostname: hostname(), sessionId: ID_F }));

    expect(latestSession(place, work)?.sessionId).toBe(ID_B);
    expect(latestSession(place, work, process.ppid)?.sessionId).toBe(ID_F);
    expect(sessionsOfDirectory(place, work).map((session) => session.sessionId)).toEqual([ID_D, ID_F, ID_B, ID_A]);
  });

  test("a session saved in history.json is found by its working directory, time and first message", () => {
    const dir = join(place.root, ID_A);
    mkdirSync(dir, { recursive: true });
    const saved = { version: 1, sessionId: ID_A, model: "m", cwd: work, savedAt: "2026-11-20T03:00:00.000Z", messages: [{ role: "user", content: "legacy question" }, { role: "assistant", content: [{ type: "text", text: "answer" }] }], turns: [{ number: 1, message: "legacy question", startedAt: 0, endedAt: 1, index: 0 }] };
    writeFileSync(join(dir, "history.json"), JSON.stringify(saved));
    writeSession(ID_B, { cwd: work, at: "2026-11-20T02:00:00.000Z" });

    const legacy = readSession(place, ID_A);
    expect(legacy?.title).toBe("legacy question");
    expect(legacy?.prompts).toBe(1);
    expect(latestSession(place, work)?.sessionId).toBe(ID_A);
  });

  test("the title is the custom title or the first Operator message with collapsed whitespace", () => {
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z" });
    writeSession(ID_B, { cwd: work, at: "2026-11-20T01:00:00.000Z", title: "Named" });

    expect(readSession(place, ID_A)?.title).toBe("question of the session");
    expect(readSession(place, ID_B)?.title).toBe("Named");
    expect(readSession(place, UNKNOWN)).toBeUndefined();
  });
});

describe("resolving session flags", () => {
  test("--session-id is checked in the order and with the messages of the original", () => {
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z" });

    expect(refusal(["--resume", ID_A, "--session-id", UNKNOWN])).toBe(
      "Error: --session-id can only be used with --continue or --resume if --fork-session is also specified.",
    );
    expect(refusal(["-c", "--session-id", UNKNOWN])).toContain("--fork-session is also specified");
    expect(refusal(["--session-id", "not-a-uuid"])).toBe("Error: Invalid session ID. Must be a valid UUID.");
    expect(refusal(["--session-id", ID_A])).toBe(`Error: Session ID ${ID_A} is already in use.`);
    expect(plan(["--session-id", UNKNOWN])).toEqual({ kind: "open", launch: { kind: "new", persist: true, sessionId: UNKNOWN } });
    expect(plan(["--resume", ID_A, "--fork-session", "--session-id", ID_A]).kind).toBe("open");
  });

  test("--no-session-persistence is refused outside print mode and turns persistence off in print mode", () => {
    expect(refusal(["--no-session-persistence"], true)).toBe("Error: --no-session-persistence can only be used with --print mode.");
    expect(refusal(["--no-session-persistence"], false, false)).toContain("only be used with --print mode");
    expect(plan(["--no-session-persistence", "-p", "x"])).toEqual({ kind: "open", launch: { kind: "new", persist: false } });
  });

  test("--continue opens the latest session and without one starts a new session except in the terminal", () => {
    expect(refusal(["--continue"], true)).toBe("No conversation found to continue");
    expect(plan(["-c", "-p", "x"])).toEqual({ kind: "open", launch: { kind: "new", persist: true } });
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z" });

    expect(plan(["-c", "--fork-session", "--session-id", UNKNOWN, "--resume-session-at", ID_B])).toEqual({
      kind: "open",
      launch: { kind: "resume", target: { sessionId: ID_A }, fork: true, persist: true, newSessionId: UNKNOWN },
    });
  });

  test("--resume finds a session by identifier, transcript path or exact title", () => {
    const path = writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z", title: "Release Notes" });
    writeSession(ID_B, { cwd: work, at: "2026-11-20T02:00:00.000Z", title: "Twice" });
    writeSession(ID_C, { cwd: work, at: "2026-11-20T03:00:00.000Z", title: "twice " });
    const resumed = (target: Row): LaunchPlan => ({ kind: "open", launch: { kind: "resume", target, fork: false, persist: true } } as LaunchPlan);

    expect(plan(["--resume", ID_A, "-p", "x"])).toEqual(resumed({ sessionId: ID_A }));
    expect(plan(["--resume", path, "-p", "x"])).toEqual(resumed({ path }));
    expect(plan(["--resume", "release notes", "-p", "x"])).toEqual(resumed({ sessionId: ID_A }));
    expect(refusal(["--resume", UNKNOWN], true)).toBe(`No conversation found with session ID: ${UNKNOWN}`);
    expect(refusal(["--resume", join(work, "missing.jsonl")])).toBe(`No conversation found with session ID: ${join(work, "missing.jsonl")}`);
    const twice = refusal(["--resume", "twice", "-p", "x"]) ?? "";
    expect(twice.split("\n")[0]).toBe('Error: --resume "twice" matches 2 sessions. Pass one of these session IDs to disambiguate:');
    expect(twice.split("\n").slice(1).map((line) => line.trim().split(" ")[0])).toEqual([ID_C, ID_B]);
  });

  test("--resume without a matching value is refused in print mode and offers a list in the terminal", () => {
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z", prompt: "deploy the site" });
    writeSession(ID_B, { cwd: other, at: "2026-11-20T02:00:00.000Z" });

    expect(refusal(["--resume", "-p", "x"])).toBe(
      "Error: --resume requires a valid session ID or session title when used with --print. Usage: danaco-code -p --resume <session-id|title>",
    );
    expect(refusal(["--resume", "nothing", "-p", "x"])).toEndWith('. Provided value "nothing" is not a UUID and does not match any session title.');
    const listed = plan(["--resume"], true);
    expect(listed.kind === "pick" ? listed.sessions.map((session) => session.sessionId) : []).toEqual([ID_A]);
    expect(listed.kind === "pick" ? listed.open(ID_A) : undefined).toEqual({ kind: "resume", target: { sessionId: ID_A }, fork: false, persist: true });
    const searched = plan(["--resume", "deploy"], true);
    expect(searched.kind === "pick" ? searched.sessions.length : 0).toBe(1);
    expect(refusal(["--resume", "absent"], true)).toBe(NOTHING_TO_RESUME);
  });

  test("a session of another working directory is refused in the terminal with the command that resumes it", () => {
    const path = writeSession(ID_A, { cwd: other, at: "2026-11-20T01:00:00.000Z" });
    const command = `This conversation is from a different directory.\nTo resume, run:\n  cd ${other} && danaco-code --resume`;

    expect(refusal(["--resume", ID_A], true)).toBe(`${command} ${ID_A}`);
    expect(refusal(["--resume", path], true)).toBe(`${command} ${path}`);
    expect(plan(["--resume", ID_A, "-p", "x"]).kind).toBe("open");
  });

  test("--resume-session-at and --resume-drops-turn apply to --resume outside the terminal only", () => {
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z" });
    const at = ["--resume", ID_A, "--resume-session-at", ID_B];

    expect(plan([...at, "--resume-drops-turn", ID_C, "-p", "x"])).toEqual({
      kind: "open",
      launch: { kind: "resume", target: { sessionId: ID_A }, fork: false, persist: true, resumeAt: ID_B, dropsTurn: ID_C },
    });
    expect(plan(["--resume", ID_A, "--resume-drops-turn", ID_C, "-p", "x"])).toEqual({
      kind: "open",
      launch: { kind: "resume", target: { sessionId: ID_A }, fork: false, persist: true },
    });
    expect(plan(at, true)).toEqual({ kind: "open", launch: { kind: "resume", target: { sessionId: ID_A }, fork: false, persist: true } });
  });

  test("--reply-on-resume asks for the continuation turn of an interrupted turn right after the resume", () => {
    writeSession(ID_A, { cwd: work, at: "2026-11-20T01:00:00.000Z" });

    expect(plan(["--resume", ID_A, "--reply-on-resume", "-p", "x"])).toEqual({
      kind: "open",
      launch: { kind: "resume", target: { sessionId: ID_A }, fork: false, persist: true, replyOnResume: true },
    });
    expect(plan(["--resume", ID_A, "--reply-on-resume"], true)).toEqual({
      kind: "open",
      launch: { kind: "resume", target: { sessionId: ID_A }, fork: false, persist: true, replyOnResume: true },
    });
  });
});

describe("session flags of a running Code CLI", () => {
  let sandbox: SessionSandbox;
  const transcriptOf = (id: string): string => transcriptFile(sandbox, id);

  beforeEach(() => {
    sandbox = openSandbox();
  });

  afterEach(() => {
    sandbox.close();
  });

  test("a side question runs as a fork in a separate process and leaves the main transcript unchanged", async () => {
    await runCli(sandbox, ["-p", "main question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const bytes = readFileSync(transcriptOf(id));
    const run = await runCli(sandbox, sideQuestionArguments([], id), { stdin: "side question" });

    expect(run.code).toBe(0);
    expect(sideQuestionAnswer(run.stdout)).toBe("reply 2");
    expect(readFileSync(transcriptOf(id)).equals(bytes)).toBe(true);
    expect(sessionIds(sandbox)).toHaveLength(2);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: main question", "assistant: reply 1", "user: side question"]);
  }, 60_000);

  test("--resume without a value in the terminal lists the sessions of the directory and resumes the chosen one", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const chosen = await runTerminal(sandbox, ["--resume"], ["1", "next question", "/exit"]);
    const declined = await runTerminal(sandbox, ["--resume"], ["none"]);

    expect(chosen.code).toBe(0);
    expect(screen(chosen.stdout)).toContain(`  1. ${id}`);
    expect(screen(chosen.stdout)).toContain("first question");
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: next question"]);
    expect(declined.code).toBe(0);
    expect(screen(declined.stdout)).toContain("No session selected.");
    expect(sessionIds(sandbox)).toEqual([id]);
  }, 60_000);

  test("--continue in the terminal opens the most recent session of the directory", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const run = await runTerminal(sandbox, ["--continue"], ["next question", "/exit"]);

    expect(run.code).toBe(0);
    expect(screen(run.stdout)).toContain("Session " + id);
    expect(sessionIds(sandbox)).toEqual([id]);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: next question"]);
  }, 60_000);

  test("--resume of a session of another directory is refused in the terminal and allowed in print mode", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const terminal = await runTerminal(sandbox, ["--resume", id], [], { cwd: sandbox.home });
    const print = await runCli(sandbox, ["--resume", id, "-p", "second question"], { cwd: sandbox.home });

    expect(terminal.code).toBe(1);
    expect(screen(terminal.stdout)).toContain(`This conversation is from a different directory.\nTo resume, run:\n  cd ${sandbox.cwd} && danaco-code --resume ${id}`);
    expect(print.code).toBe(0);
    expect(sandbox.gateway.bodies).toHaveLength(2);
  }, 60_000);

  test("a session is resumed by its title in print mode and continued in service mode", async () => {
    await runCli(sandbox, ["-p", "first question"]);
    const id = sessionIds(sandbox)[0] ?? "";
    const title = { type: "custom-title", customTitle: "Release notes", source: "user", sessionId: id, timestamp: new Date().toISOString() };
    appendFileSync(transcriptOf(id), `${JSON.stringify(title)}\n`);
    const titled = await runCli(sandbox, ["--resume", "release notes", "-p", "second question"]);
    const service = await runService(sandbox, ["--continue"], [userRow("third question")]);
    const init = service.rows.find((row) => row["type"] === "system" && row["subtype"] === "init");

    expect([titled.code, service.code]).toEqual([0, 0]);
    expect(init?.["session_id"]).toBe(id);
    expect(sessionIds(sandbox)).toEqual([id]);
    expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual([
      "user: first question",
      "assistant: reply 1",
      "user: second question",
      "assistant: reply 2",
      "user: third question",
    ]);
  }, 60_000);

  test("--continue with --fork-session and --session-id continues the latest session in a new session with that identifier", async () => {
    const forked = "22222222-3333-4444-8555-666666666666";
    await runCli(sandbox, ["-p", "first question"]);
    const parent = sessionIds(sandbox)[0] ?? "";
    const bytes = readFileSync(transcriptOf(parent));
    const run = await runCli(sandbox, ["-c", "--fork-session", "--session-id", forked, "-p", "forked question"]);

    expect(run.code).toBe(0);
    expect(sessionIds(sandbox)).toEqual([parent, forked].sort());
    expect(readFileSync(transcriptOf(parent)).equals(bytes)).toBe(true);
    expect(messageTexts(sandbox.gateway.bodies[1] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: forked question"]);
  }, 60_000);

  test("--no-session-persistence is refused outside print mode and keeps no session files with --print", async () => {
    const terminal = await runTerminal(sandbox, ["--no-session-persistence"], []);
    const serve = await runCli(sandbox, ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence"], {
      stdin: `${JSON.stringify(userRow("hello"))}\n`,
    });
    const print = await runService(sandbox, ["--no-session-persistence"], [userRow("hello")]);
    const init = print.rows.find((row) => row["type"] === "system" && row["subtype"] === "init");

    expect([terminal.code, serve.code, print.code]).toEqual([1, 1, 0]);
    expect(screen(terminal.stdout)).toContain("Error: --no-session-persistence can only be used with --print mode.");
    expect(serve.stderr).toContain("Error: --no-session-persistence can only be used with --print mode.");
    expect(typeof init?.["session_id"]).toBe("string");
    expect(sessionIds(sandbox)).toEqual([]);
  }, 60_000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
