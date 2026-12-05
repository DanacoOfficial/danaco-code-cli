// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/session-lifecycle.test.ts
// Responsibility:   Test całościowy cyklu życia sesji Code CLI na zaślepce bramy: rozmowa wieloturowa z narzędziem zmieniającym plik, przerwanie procesu w trakcie tury, kontynuacja, przewinięcie rozmowy i plików, rozwidlenia, wznowienia z ucięciem i bez zapisu oraz przejścia między sesjami w terminalu i w usłudze.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { LOCK_FILE } from "@danaco-code-cli/engine/session/lock.ts";
import { CLI, messageTexts, openSandbox, originKind, readJsonl, runCli, runService, runTerminal, screen, sessionDir, sessionIds, textReply, toolReply, transcriptFile, userRow } from "./cli-runner.ts";
import type { Reply, Row, SessionSandbox } from "./cli-runner.ts";

const NOTES = "notes.txt";
const SONNET = "danaco-sonnet-4-5";
const HAIKU = "danaco-haiku-4-5";
const CONTINUE = "Continue from where you left off.";
const INTERRUPTED = "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]";
const WRITE_PROMPT = /^user: write (.+)$/;
const U = (n: number): string => "bbbbbbbb-0000-4000-8000-00000000000" + String(n);

let sandbox: SessionSandbox;
/**
 * Wstrzymanie odpowiedzi na wynik narzędzia, także gdy doręczenie wyniku pracy w tle zdążyło dołączyć do
 * tej samej wiadomości; `held` rozstrzyga się po nadejściu wstrzymanego żądania.
 */
let hold = false;
let arrived: () => void = () => undefined;

/**
 * Scenariusz bramy według treści: `write <treść>` wywołuje narzędzie Write na pliku notatek, `change the
 * notes` zmienia plik po stronie bramy i wywołuje nieznane narzędzie, pozostałe wiadomości dostają tekst.
 */
function scripted(body: Row, index: number): Reply | Promise<Reply> {
  const last = messageTexts(body).at(-1) ?? "";
  const write = WRITE_PROMPT.exec(last);
  if (write !== null) return toolReply("call-" + String(index), "Write", { file_path: join(sandbox.cwd, NOTES), content: (write[1] ?? "") + "\n" });
  if (last === "user: change the notes") {
    writeFileSync(join(sandbox.cwd, NOTES), "changed in service\n");
    return toolReply("call-" + String(index), "MissingTool", { value: index });
  }
  if (last.startsWith("user: tool_result") && hold) {
    arrived();
    return new Promise(() => undefined);
  }
  return textReply("reply " + String(index));
}

beforeEach(() => {
  hold = false;
  sandbox = openSandbox(scripted);
});

afterEach(() => {
  sandbox.close();
});

function notes(): string {
  return readFileSync(join(sandbox.cwd, NOTES), "utf8");
}

function bodyEndingWith(text: string): Row {
  const body = sandbox.gateway.bodies.find((item) => messageTexts(item).at(-1) === text);
  if (body === undefined) throw new Error("No request ends with: " + text);
  return body;
}

function transcriptOf(id: string): Row[] {
  return readJsonl(transcriptFile(sandbox, id));
}

function bytesOf(id: string): string {
  return readFileSync(transcriptFile(sandbox, id), "utf8");
}

/** `uuid` wpisu łańcucha bieżącej rozmowy: wiadomość Operatora o treści `text` albo ostatni wpis `assistant` przed nią. */
function promptEntry(id: string, text: string): Row {
  const row = transcriptOf(id).findLast((entry) => originKind(entry) === "human" && (entry["message"] as Row)["content"] === text);
  if (row === undefined) throw new Error("No prompt: " + text);
  return row;
}

/** Wpis `assistant` kończący turę przed wiadomością `prompt`; wpisy `system` między nimi są pomijane. */
function replyBefore(id: string, prompt: Row): Row {
  const rows = transcriptOf(id);
  let entry = rows.find((row) => row["uuid"] === prompt["parentUuid"]);
  while (entry?.["type"] === "system") entry = rows.find((row) => row["uuid"] === entry?.["parentUuid"]);
  if (entry === undefined) throw new Error("No reply before the prompt");
  return entry;
}

/**
 * Proces Code CLI zabity sygnałem SIGKILL, gdy zaślepka bramy wstrzyma żądanie, a narzędzie wykonujące się
 * równolegle z tym żądaniem skończy pracę (`done`), najdłużej do 10 s.
 */
async function killedRun(args: readonly string[], done: () => boolean): Promise<number> {
  const held = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  hold = true;
  const child = Bun.spawn([process.execPath, CLI, ...args], { cwd: sandbox.cwd, env: sandbox.env, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  await Promise.race([held, child.exited]);
  for (let waited = 0; !done() && waited < 10_000; waited += 50) await Bun.sleep(50);
  child.kill("SIGKILL");
  const code = await child.exited;
  hold = false;
  return code;
}

test("a terminal session continues an interrupted turn with its model, rewinds conversation and files, forks and is resumed with and without truncation", async () => {
  await runCli(sandbox, ["-p", "other question"]);
  const other = sessionIds(sandbox)[0] ?? "";
  const edits = ["--permission-mode", "acceptEdits"];
  const first = await runCli(sandbox, ["--model", SONNET, ...edits, "-p", "write version 1"]);
  const main = sessionIds(sandbox).find((id) => id !== other) ?? "";
  const second = await runCli(sandbox, ["--resume", main, ...edits, "-p", "write version 2"]);
  const killed = await killedRun(["--resume", main, ...edits, "-p", "write version 3"], () => notes() === "version 3\n");
  const afterKill = transcriptOf(main);

  expect([first.code, second.code]).toEqual([0, 0]);
  expect(killed).not.toBe(0);
  expect(notes()).toBe("version 3\n");
  expect(bodyEndingWith("user: write version 2")["model"]).toBe(SONNET);
  const killedCall = afterKill.findLast((row) => row["type"] === "assistant");
  expect(killedCall).toMatchObject({ message: { stop_reason: "tool_use" } });
  expect(afterKill.findLast((row) => typeof row["uuid"] === "string")).toMatchObject({
    type: "user",
    parentUuid: killedCall?.["uuid"],
    sourceToolAssistantUUID: killedCall?.["uuid"],
    message: { content: [{ type: "tool_result" }] },
  });

  const terminal = await runTerminal(sandbox, ["--continue", "--reply-on-resume"], ["/rewind 2", "y", "\u0015after the rewind", "/exit"]);
  const text = screen(terminal.stdout);
  const continued = bodyEndingWith("user: tool_result | " + CONTINUE);
  const rewound = messageTexts(bodyEndingWith("user: after the rewind"));

  expect(terminal.code).toBe(0);
  expect(text).toContain("Session " + main);
  expect(continued["model"]).toBe(SONNET);
  expect(JSON.stringify(continued["messages"])).not.toContain(INTERRUPTED);
  expect(transcriptOf(main).filter((row) => row["subtype"] === "session_resumed").map((row) => row["interruption"])).toEqual(["none", "none", "interrupted_turn"]);
  expect(transcriptOf(main).findLast((row) => row["subtype"] === "session_resumed")).toMatchObject({ tail: "tool_result", stale: false, continued: true });
  expect(transcriptOf(main).find((row) => originKind(row) === "auto-continuation")).toMatchObject({ isMeta: true, message: { content: [{ type: "text", text: CONTINUE }] } });
  expect(text).toContain("Rewind to turn 2? [y/N]");
  expect(text).toContain("> write version 2");
  expect(notes()).toBe("version 1\n");
  expect(rewound[0]).toBe("user: write version 1");
  expect(rewound.join("\n")).not.toContain("version 2");
  expect(rewound.join("\n")).not.toContain("version 3");
  expect(transcriptOf(main).some((row) => row["type"] === "last-prompt" && row["reason"] === "rewind")).toBe(true);

  const inSession = await runTerminal(sandbox, ["--resume", main], ["/fork", "/resume " + other, "in the other session", "/exit"]);
  const shown = screen(inSession.stdout);
  const forkedId = /Forked conversation into session (\S+)\. Resume it with/.exec(shown)?.[1] ?? "";
  const switched = bodyEndingWith("user: in the other session");

  expect(inSession.code).toBe(0);
  expect(transcriptOf(forkedId)[0]).toMatchObject({ subtype: "session_start", transition: "fork", parentSessionId: main });
  expect(shown).toContain("Resumed session " + other + " (other question).");
  expect(messageTexts(switched)).toEqual(["user: other question", "assistant: reply 1", "user: in the other session"]);
  expect(switched["model"]).toBe(HAIKU);

  const source = bytesOf(main);
  const fork = await runCli(sandbox, ["--resume", main, "--fork-session", "-p", "forked question"]);
  const forkTarget = sessionIds(sandbox).find((id) => ![main, other, forkedId].includes(id)) ?? "";
  expect(fork.code).toBe(0);
  expect(bytesOf(main)).toBe(source);
  expect(messageTexts(bodyEndingWith("user: forked question")).slice(-3, -1)).toEqual(["user: after the rewind", expect.stringMatching(/^assistant: reply \d+$/)]);
  expect(transcriptOf(forkTarget)[0]).toMatchObject({ transition: "fork", parentSessionId: main });

  const back = await runCli(sandbox, ["--resume", main, "-p", "back in the source"]);
  const backTexts = messageTexts(bodyEndingWith("user: back in the source"));
  expect(back.code).toBe(0);
  expect(backTexts).toContain("user: after the rewind");
  expect(backTexts.join("\n")).not.toContain("forked question");

  const lastPrompt = promptEntry(main, "back in the source");
  const kept = replyBefore(main, lastPrompt);
  const at = ["--resume", main, "--resume-session-at", String(kept["uuid"])];
  const refused = await runCli(sandbox, [...at, "--resume-drops-turn", String(promptEntry(main, "after the rewind")["uuid"]), "-p", "dropped twice"]);
  const truncated = await runCli(sandbox, [...at, "--resume-drops-turn", String(lastPrompt["uuid"]), "-p", "after the truncation"]);
  const truncatedTexts = messageTexts(bodyEndingWith("user: after the truncation"));

  expect(kept).toMatchObject({ type: "assistant" });
  expect(transcriptOf(main).find((row) => row["uuid"] === lastPrompt["parentUuid"])).toMatchObject({ type: "system", subtype: "session_resumed" });
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain("range does not start with the declared turn prompt");
  expect(truncated.code).toBe(0);
  expect(truncatedTexts).toContain("user: after the rewind");
  expect(truncatedTexts.join("\n")).not.toContain("back in the source");
  expect(transcriptOf(main).some((row) => row["type"] === "last-prompt" && row["reason"] === "resume_at")).toBe(true);

  const saved = bytesOf(main);
  const journal = readFileSync(join(sessionDir(sandbox, main), "events.jsonl"), "utf8");
  const sessions = sessionIds(sandbox);
  const volatile = await runCli(sandbox, ["--resume", main, "--no-session-persistence", "-p", "not saved"]);
  expect(volatile.code).toBe(0);
  expect(messageTexts(bodyEndingWith("user: not saved"))).toContain("user: after the truncation");
  expect(bytesOf(main)).toBe(saved);
  expect(readFileSync(join(sessionDir(sandbox, main), "events.jsonl"), "utf8")).toBe(journal);
  expect(sessionIds(sandbox)).toEqual(sessions);
}, 240_000);

test("a service session migrates history.json, continues its interrupted turn, rewinds files and conversation, forks and switches to another session", async () => {
  await runCli(sandbox, ["-p", "other question"]);
  const other = sessionIds(sandbox)[0] ?? "";
  const legacyId = randomUUID();
  const dir = sessionDir(sandbox, legacyId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const call = { type: "tool_use", id: "toolu_legacy", name: "Read", input: { file_path: join(sandbox.cwd, NOTES) } };
  const messages = [
    { role: "user", content: "old question" },
    { role: "assistant", content: [{ type: "text", text: "old answer" }] },
    { role: "user", content: "read the notes" },
    { role: "assistant", content: [call] },
  ];
  const turns = [
    { number: 1, message: "old question", startedAt: 1, endedAt: 2, index: 0 },
    { number: 2, message: "read the notes", startedAt: 3, endedAt: null, index: 2 },
  ];
  const legacy = JSON.stringify({ version: 1, sessionId: legacyId, model: SONNET, cwd: sandbox.cwd, savedAt: new Date().toISOString(), messages, turns }) + "\n";
  writeFileSync(join(dir, "history.json"), legacy, { mode: 0o600 });
  writeFileSync(join(sandbox.cwd, NOTES), "original\n");
  const control = (requestId: string, request: Row): Row => ({ type: "control_request", request_id: requestId, request });
  const rows = [
    userRow("first service question", U(3)),
    userRow("change the notes", U(4)),
    control("files-preview", { subtype: "rewind_files", user_message_id: U(4), dry_run: true }),
    control("files", { subtype: "rewind_files", user_message_id: U(4) }),
    control("conversation", { subtype: "rewind_conversation", target_message_uuid: U(4) }),
    userRow("/fork"),
    userRow("/fork answer in the background"),
    userRow("after the service rewind", U(5)),
    userRow("/resume " + other),
    userRow("in the other session"),
    userRow("/branch Service branch"),
    userRow("in the branch"),
  ];
  const run = await runService(sandbox, ["--resume", legacyId, "--reply-on-resume"], rows);
  const response = (id: string): Row | undefined => (run.rows.find((row) => row["type"] === "control_response" && (row["response"] as Row)["request_id"] === id)?.["response"] as Row | undefined);
  const inits = [...new Set(run.rows.filter((row) => row["type"] === "system" && row["subtype"] === "init").map((row) => row["session_id"]))];
  const continued = bodyEndingWith("user: tool_result | " + CONTINUE);
  const outputs = run.rows.filter((row) => row["subtype"] === "local_command_output").map((row) => String(row["content"]));
  const forkedIds = outputs.flatMap((text) => /^Forked conversation into session (\S+)\. Resume/.exec(text)?.[1] ?? []);
  const [forkedId = "", background = ""] = forkedIds;
  const branchId = /You are now in the new branch \(session (\S+)\)/.exec(outputs.join("\n"))?.[1] ?? "";
  const migrated = transcriptOf(legacyId);
  // Proces w tle kończy turę własnym wpisem `turn_duration` (bez `forkedFrom` kopii) i zamyka sesję usunięciem blokady.
  const answered = (): boolean =>
    transcriptOf(background).some((row) => row["subtype"] === "turn_duration" && row["forkedFrom"] === undefined) && !existsSync(join(sessionDir(sandbox, background), LOCK_FILE));
  for (let waited = 0; !answered() && waited < 30_000; waited += 100) await Bun.sleep(100);

  expect(run.code).toBe(0);
  expect(readFileSync(join(dir, "history.json"), "utf8")).toBe(legacy);
  expect(migrated[0]).toMatchObject({ subtype: "session_start", transition: "migrated", source: "history.json" });
  expect(continued["model"]).toBe(SONNET);
  expect(messageTexts(continued).slice(0, 4)).toEqual(["user: old question", "assistant: old answer", "user: read the notes", "assistant: tool_use:Read"]);
  expect(JSON.stringify(continued["messages"])).toContain(INTERRUPTED);
  expect(migrated.find((row) => originKind(row) === "auto-continuation")).toMatchObject({ isMeta: true });
  expect(response("files-preview")).toMatchObject({ subtype: "success", response: { canRewind: true, filesChanged: [join(sandbox.cwd, NOTES)] } });
  expect(response("files")).toMatchObject({ subtype: "success", response: { canRewind: true } });
  expect(notes()).toBe("original\n");
  expect(response("conversation")).toMatchObject({ subtype: "success", response: { rewound: true, prefillText: "change the notes" } });
  expect(transcriptOf(forkedId)[0]).toMatchObject({ subtype: "session_start", transition: "fork", parentSessionId: legacyId });
  expect(messageTexts(bodyEndingWith("user: after the service rewind")).join("\n")).not.toContain("change the notes");
  expect(messageTexts(bodyEndingWith("user: after the service rewind"))).toContain("user: first service question");
  expect(inits).toEqual([legacyId, other, branchId]);
  expect(messageTexts(bodyEndingWith("user: in the other session"))).toEqual(["user: other question", "assistant: reply 1", "user: in the other session"]);
  expect(bodyEndingWith("user: in the other session")["model"]).toBe(HAIKU);
  expect(outputs).toContain("Forked conversation into session " + background + ". Resume it with: /resume " + background + "\nThe prompt runs in the forked session in the background.");
  expect(answered()).toBe(true);
  expect(messageTexts(bodyEndingWith("user: answer in the background"))).toContain("user: first service question");
  expect(transcriptOf(branchId)[0]).toMatchObject({ subtype: "session_start", transition: "branch", parentSessionId: other });
  expect(transcriptOf(branchId).find((row) => row["type"] === "custom-title")).toMatchObject({ customTitle: "Service branch", source: "branch" });
  expect(messageTexts(bodyEndingWith("user: in the branch")).slice(0, 3)).toEqual(["user: other question", "assistant: reply 1", "user: in the other session"]);
}, 240_000);

test("a side question of a service session started by cli.ts is answered by a forked Code CLI process and leaves the session transcript unchanged", async () => {
  const question = { type: "control_request", request_id: "btw-1", request: { subtype: "side_question", question: "side question" } };
  const run = await runService(sandbox, [], [userRow("first question"), question, userRow("second question")]);
  const id = String(run.rows.find((row) => row["type"] === "system" && row["subtype"] === "init")?.["session_id"]);
  const response = run.rows.find((row) => row["type"] === "control_response" && (row["response"] as Row)["request_id"] === "btw-1")?.["response"] as Row | undefined;
  const side = bodyEndingWith("user: side question");

  expect(run.code).toBe(0);
  expect(response).toMatchObject({ subtype: "success", response: { response: expect.stringMatching(/^reply \d+$/), synthetic: false } });
  expect(messageTexts(side).slice(0, 2)).toEqual(["user: first question", "assistant: reply 1"]);
  expect(transcriptOf(id).some((row) => JSON.stringify(row["message"] ?? "").includes("side question"))).toBe(false);
  expect(messageTexts(bodyEndingWith("user: second question")).join("\n")).not.toContain("side question");
}, 120_000);

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
