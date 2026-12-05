// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/in-session.test.ts
// Responsibility:   Testy zakresu inSession na poziomie modułów: klasa ogona łańcucha przy wznowieniu, wyniki zastępcze i zgody wycofane, wygasanie i odmowy przewijania rozmowy, przywracanie plików przez narzędzia natywne oraz wybór sesji i tytuł gałęzi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { APPROVAL_EXPIRED, CALL_INTERRUPTED, NOT_IN_COPY, applyPlaceholders, classifyTail, planResume, resumeConversation, sessionModel } from "@danaco-code-cli/engine/session/resume.ts";
import type { ResumeEntry } from "@danaco-code-cli/engine/session/resume.ts";
import { SNAPSHOT_MISSING, createRewinder, hostApproved, isExpired, rewindTarget } from "@danaco-code-cli/engine/session/rewind.ts";
import type { NativeCall, RewinderOptions } from "@danaco-code-cli/engine/session/rewind.ts";
import type { ConversationControl } from "@danaco-code-cli/engine/engine/conversation.ts";
import { branchTitle, chooseResume } from "@danaco-code-cli/engine/session/switch.ts";
import type { SessionDirectory, SessionListing } from "@danaco-code-cli/engine/session/switch.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { messageTexts, openSandbox, originKind, readJsonl, runCli, runService, runTerminal, screen, sessionIds, textReply, transcriptFile, userRow } from "./cli-runner.ts";
import type { SessionSandbox } from "./cli-runner.ts";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const SOURCE = "11111111-2222-4333-8444-555555555555";
const prompt: ResumeEntry = { type: "user", origin: { kind: "human" }, message: { content: "run the tool" } };
const call: ResumeEntry = { type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: {} }] } };
const copiedCall: ResumeEntry = { ...call, forkedFrom: { sessionId: SOURCE, messageUuid: "m-1" } };
const results: ResumeEntry = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } };
const reply: ResumeEntry = { type: "assistant", message: { content: [{ type: "text", text: "done" }] } };
const ended: ResumeEntry = { type: "system", subtype: "turn_duration" };
const options = { now: 10_000_000, maxAgeMs: 0, prompt: "Continue from where you left off.", autoResume: false };

describe("interrupted turn", () => {
  test("the tail of the chain is classified as in the original", () => {
    expect(classifyTail([prompt, call, results, reply, ended])).toEqual({ interruption: "none" });
    expect(classifyTail([prompt, reply])).toEqual({ interruption: "none", tail: "reply" });
    expect(classifyTail([prompt])).toEqual({ interruption: "interrupted_prompt" });
    expect(classifyTail([prompt, call])).toEqual({ interruption: "interrupted_turn", tail: "unresolved_call" });
    expect(classifyTail([prompt, call, results])).toEqual({ interruption: "interrupted_turn", tail: "tool_result" });
    expect(classifyTail([prompt, reply, ended, { type: "user", origin: { kind: "task-notification" }, message: { content: "event" } }])).toEqual({ interruption: "interrupted_turn", tail: "task_notification" });
    expect(classifyTail([prompt, call, results, { type: "user", origin: { kind: "auto-continuation" }, message: { content: "go on" } }])).toEqual({ interruption: "interrupted_turn" });
    expect(classifyTail([{ type: "user", isCompactSummary: true, message: { content: "summary" } }])).toEqual({ interruption: "none", tail: "compact_summary" });
  });

  test("an unresolved call gets the interrupted result and the turn continues with the resume prompt", () => {
    const plan = planResume({ entries: [prompt, call], pending: [], lastActivity: options.now - 120_000, forked: false }, options);
    expect(plan.state).toEqual({ interruption: "interrupted_turn", tail: "unresolved_call", stale: false, ageMinutes: 2, continued: true });
    expect(plan.placeholders).toEqual([{ type: "tool_result", tool_use_id: "toolu_1", content: CALL_INTERRUPTED, is_error: true }]);
    expect(plan.continuation).toEqual([{ type: "text", text: options.prompt }]);
    const history: MessageParam[] = [{ role: "user", content: "run the tool" }, { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: {} }] }];
    applyPlaceholders(history, plan.placeholders);
    expect(history.at(-1)).toEqual({ role: "user", content: plan.placeholders });
  });

  test("an approval left unanswered is withdrawn and a forked copy reports a call recorded by its source", () => {
    const pending = [{ requestId: "req-1", toolUseId: "toolu_1", tool: "Bash" }];
    const asked = planResume({ entries: [prompt, call], pending, lastActivity: options.now, forked: false }, options);
    expect(asked.placeholders[0]?.content).toBe(APPROVAL_EXPIRED);
    expect(asked.withdrawn).toEqual(pending);
    const copy = planResume({ entries: [prompt, copiedCall], pending: [], lastActivity: options.now, forked: true }, options);
    expect(copy.placeholders[0]?.content).toBe(NOT_IN_COPY);
    const own = planResume({ entries: [prompt, call], pending: [], lastActivity: options.now, forked: true }, options);
    expect(own.placeholders[0]?.content).toBe(CALL_INTERRUPTED);
  });

  test("a turn older than the age limit is stale and is not continued, an interrupted prompt is resubmitted", () => {
    const stale = planResume({ entries: [prompt, call], pending: [], lastActivity: options.now - 5_000, forked: false }, { ...options, maxAgeMs: 1 });
    expect(stale.state).toMatchObject({ stale: true, continued: false });
    expect(stale.continuation).toBeUndefined();
    expect(stale.placeholders).toHaveLength(1);
    const resubmit = planResume({ entries: [prompt], pending: [], lastActivity: options.now, forked: false }, options);
    expect(resubmit.continuation).toEqual([]);
    expect(resubmit.state.continued).toBe(true);
  });

  test("resuming records the withdrawn approvals and session_resumed and restores plan mode only without a fork", () => {
    const history: MessageParam[] = [{ role: "user", content: "run the tool" }, { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: {} }] }];
    const recorded: unknown[] = [];
    const pending = [{ requestId: "req-1", toolUseId: "toolu_1", tool: "Bash" }];
    const input = { entries: [prompt, call], pending, lastActivity: options.now, forked: false, title: "t", permissionMode: "plan" };
    const resumed = resumeConversation(input, options, { history, record: (entry) => void recorded.push(entry) });
    expect(recorded).toEqual([
      { type: "permission-request", requestId: "req-1", toolUseId: "toolu_1", tool: "Bash", state: "withdrawn" },
      { type: "system", subtype: "session_resumed", interruption: "interrupted_turn", tail: "unresolved_call", stale: false, ageMinutes: 0, continued: true },
    ]);
    expect(history).toHaveLength(3);
    expect(resumed.restored).toMatchObject({ planMode: true, title: "t", withdrawn: pending, autoResume: false });
    expect(resumeConversation({ ...input, forked: true }, options, { history: [], record: () => {} }).restored.planMode).toBe(false);
    expect(resumeConversation(input, { ...options, autoResume: true }, { history: [], record: () => {} }).restored.autoResume).toBe(true);
    expect(resumeConversation({ ...input, entries: [prompt, reply] }, { ...options, autoResume: true }, { history: [], record: () => {} }).restored.autoResume).toBe(false);
  });

  test("the model of a resumed session comes from the flag, then the configured variable, then the transcript", () => {
    expect(sessionModel("flag-model", { DANACO_CODE_CLI_ENGINE_MODEL: "env-model" }, "saved-model", "env-model")).toBe("flag-model");
    expect(sessionModel(undefined, { DANACO_CODE_CLI_ENGINE_MODEL: "env-model" }, "saved-model", "env-model")).toBe("env-model");
    expect(sessionModel(undefined, {}, "saved-model", "danaco-haiku-4-5")).toBe("saved-model");
    expect(sessionModel(undefined, { DANACO_CODE_CLI_ENGINE_MODEL: " " }, undefined, "danaco-haiku-4-5")).toBe("danaco-haiku-4-5");
  });
});

function control(turns: { number: number; message: string }[]): ConversationControl & { cuts: number[] } {
  const cuts: number[] = [];
  return {
    cuts,
    turns: () => turns.map((turn) => ({ ...turn, startedAt: 0, endedAt: 1 })),
    stop: async () => undefined,
    truncate: async (turn) => {
      cuts.push(turn);
      return { branch: "leaf-" + String(turn), removed: turns.filter((item) => item.number >= turn).length };
    },
    inject: async () => undefined,
    restore: async () => ({ restored: false, branch: null }),
  };
}

function rewinder(call: NativeCall, overrides: Partial<RewinderOptions> = {}) {
  const conversation = control([
    { number: 1, message: "first question" },
    { number: 2, message: "second question" },
  ]);
  const options: RewinderOptions = {
    call,
    conversation: () => conversation,
    resolve: (uuid) => (uuid === "m2" ? { kind: "prompt", turn: 2, text: "second question", precedingAssistantUuid: "a1" } : uuid === "r1" ? { kind: "tool_result" } : undefined),
    running: () => false,
    now: () => 1_000_000,
    maxAgeMs: 1_800_000,
    ...overrides,
  };
  return { rewind: createRewinder(options), conversation };
}

describe("rewind", () => {
  test("rewind_conversation cuts at the target prompt and refuses missing targets, split tool calls and running turns", async () => {
    const none: NativeCall = async () => ({ ok: true, text: "", data: {} });
    const { rewind, conversation } = rewinder(none);
    expect(await rewind.conversation({ target: "m2", receivedAt: 1_000_000 })).toEqual({ rewound: true, prefillText: "second question", precedingAssistantUuid: "a1" });
    expect(conversation.cuts).toEqual([2]);
    expect(await rewind.conversation({ target: "zz", receivedAt: 1_000_000 })).toMatchObject({ rewound: false, reason: "target_not_found", error: "target not found" });
    expect(await rewind.conversation({ target: "r1", receivedAt: 1_000_000 })).toMatchObject({ rewound: false, reason: "target_splits_tool_call", error: "target splits a tool call" });
    const busy = rewinder(none, { running: () => true }).rewind;
    expect(await busy.conversation({ target: "m2", receivedAt: 1_000_000 })).toMatchObject({ rewound: false, reason: "turn_running" });
  });

  test("a request past expires_at or stored longer than the limit is refused as expired", async () => {
    expect(isExpired({ target: "m2", receivedAt: 1_000, expiresAt: "1970-01-01T00:00:00.500Z" }, 1_000, 0)).toBe(true);
    expect(isExpired({ target: "m2", receivedAt: 1_000, expiresAt: 999 }, 1_000, 0)).toBe(true);
    expect(isExpired({ target: "m2", receivedAt: 1_000, expiresAt: "not a date" }, 1_000, 0)).toBe(false);
    expect(isExpired({ target: "m2", receivedAt: 1_000 }, 1_002, 1)).toBe(true);
    expect(isExpired({ target: "m2", receivedAt: 1_000 }, 1_000 + 1_800_000, 1_800_000)).toBe(false);
    const { rewind, conversation } = rewinder(async () => ({ ok: true, text: "", data: {} }), { now: () => 2_000_000, maxAgeMs: 1 });
    expect(await rewind.conversation({ target: "m2", receivedAt: 1_000_000 })).toEqual({ rewound: false, prefillText: null, precedingAssistantUuid: null, error: "expired", reason: "expired" });
    expect(conversation.cuts).toEqual([]);
  });

  test("files are restored through SessionRewind and SessionCheckpoint with a one-time approval of the plan", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const approved: boolean[] = [];
    const native: NativeCall = async (tool, input) => {
      calls.push([tool, input]);
      if (tool === "SessionRewind") return { ok: true, text: "", data: { point: "cp-3" } };
      if (input["plan_id"] === undefined) return { ok: true, text: "", data: { plan_id: "plan-7", steps: [{ path: "/w/a.txt", kind: "modify" }] } };
      approved.push(hostApproved({ tool, sideEffects: "write", input }), hostApproved({ tool, sideEffects: "write", input }));
      return { ok: true, text: "", data: { operations: ["modify /w/a.txt"], remaining: 0 } };
    };
    const { rewind, conversation } = rewinder(native);
    const outcome = await rewind.turn(2, "both");
    expect(outcome).toMatchObject({ ok: true, prefill: "second question" });
    expect(calls).toEqual([
      ["SessionRewind", { action: "preview", turn: 2 }],
      ["SessionCheckpoint", { action: "restore", checkpoint_id: "cp-3" }],
      ["SessionCheckpoint", { action: "restore", plan_id: "plan-7", confirm_external: true }],
    ]);
    expect(approved).toEqual([true, false]);
    expect(conversation.cuts).toEqual([2]);
    expect(hostApproved({ tool: "SessionCheckpoint", sideEffects: "write", input: { plan_id: "plan-7" } })).toBe(false);
    expect(await rewind.files("m2", true)).toEqual({ canRewind: true, filesChanged: ["/w/a.txt"] });
  });

  test("a missing checkpoint and a restore that changed no file are reported as in the original", async () => {
    const missing = rewinder(async () => ({ ok: false, text: "Brak punktu automatycznego sprzed tury 2.", data: {} })).rewind;
    expect(await missing.files("m2", false)).toEqual({ canRewind: false, filesChanged: [], error: SNAPSHOT_MISSING });
    expect(await missing.turn(2, "code")).toEqual({ ok: false, text: "Files not rewound: The selected snapshot was not found." });
    const failing: NativeCall = async (tool, input) => {
      if (tool === "SessionRewind") return { ok: true, text: "", data: { point: "cp-0" } };
      if (input["plan_id"] === undefined) return { ok: true, text: "", data: { plan_id: "plan-1", steps: [{ path: "/w/a.txt" }, { path: "/w/b.txt" }] } };
      return { ok: false, text: "", data: { operations: [], remaining: 2 } };
    };
    expect(await rewinder(failing).rewind.files("m2", false)).toEqual({ canRewind: false, filesChanged: [], error: "No files were restored: 2 files failed (backup missing, or the file could not be updated)" });
  });

  test("a target is found by the turn of a client row or by an entry of the chain, with the assistant entry before it", () => {
    const entries = [
      { type: "system", uuid: "e0" },
      { type: "user", uuid: "e1", turn: 1, origin: { kind: "human" }, message: { content: "first" } },
      { type: "assistant", uuid: "e2", message: { content: [{ type: "tool_use", id: "t" }] } },
      { type: "user", uuid: "e3", message: { content: [{ type: "tool_result", tool_use_id: "t" }] } },
      { type: "assistant", uuid: "e4", message: { content: "done" } },
      { type: "user", uuid: "e5", turn: 2, origin: { kind: "human" }, message: { content: "second" } },
    ];
    const turns = [
      { number: 1, message: "first" },
      { number: 2, message: "second" },
    ];
    expect(rewindTarget(entries, turns, "row-2", 2)).toEqual({ kind: "prompt", turn: 2, text: "second", precedingAssistantUuid: "e4" });
    expect(rewindTarget(entries, turns, "e1", undefined)).toEqual({ kind: "prompt", turn: 1, text: "first", precedingAssistantUuid: null });
    expect(rewindTarget(entries, turns, "e3", undefined)).toEqual({ kind: "tool_result" });
    expect(rewindTarget(entries, turns, "e4", undefined)).toBeUndefined();
    expect(rewindTarget(entries, turns, "row-9", 9)).toBeUndefined();
  });

  test("the turn list names the checkpoint before each turn", async () => {
    const native: NativeCall = async () => ({ ok: true, text: "", data: { points: [{ id: "cp-2", kind: "auto", turn: 1 }, { id: "cp-1", kind: "auto", turn: 1 }] } });
    const text = await rewinder(native).rewind.list();
    expect(text).toContain("1. 1970-01-01T00:00:00.000Z · before: cp-0 · first question");
    expect(text).toContain("2. 1970-01-01T00:00:00.000Z · before: cp-2 · second question");
  });
});

function directory(sessions: SessionListing[]): SessionDirectory {
  return {
    recent: (limit) => sessions.slice(0, limit),
    find: (value) => sessions.filter((session) => session.sessionId === value || session.title === value),
    titles: () => new Set(sessions.flatMap((session) => (session.title === undefined ? [] : [session.title]))),
  };
}

describe("session switch", () => {
  test("/resume lists recent sessions, opens one match and reports a missing or ambiguous value", () => {
    const sessions = [
      { sessionId: "a", title: "build", lastActivity: 0 },
      { sessionId: "b", title: "build", lastActivity: 0 },
      { sessionId: "c", title: "docs", lastActivity: 0 },
    ];
    expect(chooseResume(directory(sessions), undefined)).toMatchObject({ kind: "text", error: false });
    expect(chooseResume(directory(sessions), "docs")).toEqual({ kind: "open", session: { sessionId: "c", title: "docs", lastActivity: 0 } });
    expect(chooseResume(directory(sessions), "x")).toEqual({ kind: "text", text: "No conversation found with session ID: x", error: true });
    expect(chooseResume(directory(sessions), "build")).toMatchObject({ kind: "text", error: true });
  });

  test("a branch title takes the requested name or the first free (Branch N) suffix", () => {
    expect(branchTitle("plan", "mine", new Set())).toBe("mine");
    expect(branchTitle("plan", undefined, new Set())).toBe("plan (Branch)");
    expect(branchTitle("plan", undefined, new Set(["plan (Branch)", "plan (Branch 2)"]))).toBe("plan (Branch 3)");
    expect(branchTitle(undefined, undefined, new Set())).toBe("Conversation (Branch)");
  });
});

describe("plan mode on resume", () => {
  function initOf(rows: readonly Record<string, unknown>[]): Record<string, unknown> | undefined {
    return rows.find((row) => row["type"] === "system" && row["subtype"] === "init");
  }

  test("a resumed session returns to plan mode without a mode flag, a forked one keeps the mode of its flags", async () => {
    const sandbox = openSandbox();
    try {
      await runService(sandbox, ["--permission-mode", "plan"], [userRow("first question")]);
      const id = sessionIds(sandbox)[0] ?? "";
      const resumed = await runService(sandbox, ["--resume", id], [userRow("second question")]);
      const forked = await runService(sandbox, ["--resume", id, "--fork-session"], [userRow("third question")]);
      const modes = readJsonl(transcriptFile(sandbox, id)).filter((row) => row["type"] === "permission-mode");

      expect(modes.at(0)).toMatchObject({ permissionMode: "plan" });
      expect(initOf(resumed.rows)?.["permissionMode"]).toBe("plan");
      expect(initOf(forked.rows)?.["permissionMode"]).toBe("default");
    } finally {
      sandbox.close();
    }
  }, 120_000);
});

describe("session commands in the other mode", () => {
  test("/fork in the terminal copies the conversation into a new session and stays in the current one", async () => {
    const sandbox = openSandbox();
    try {
      await runCli(sandbox, ["-p", "first question"]);
      const source = sessionIds(sandbox)[0] ?? "";
      const run = await runTerminal(sandbox, ["--resume", source], ["/fork", "after the fork", "/exit"]);
      const forked = sessionIds(sandbox).find((id) => id !== source) ?? "";
      const prompts = (id: string) => readJsonl(transcriptFile(sandbox, id)).filter((row) => row["type"] === "user" && originKind(row) === "human");

      expect(run.code).toBe(0);
      expect(screen(run.stdout)).toContain("Forked conversation into session " + forked + ". Resume it with: /resume " + forked);
      expect(prompts(source)).toHaveLength(2);
      expect(prompts(forked)).toHaveLength(1);
    } finally {
      sandbox.close();
    }
  }, 120_000);

  test("/rewind and rewind_files in service mode restore the files of the turn without asking and cut the conversation", async () => {
    const holder: { sandbox?: SessionSandbox } = {};
    const sandbox = openSandbox((_body, index) => {
      if (index === 2) writeFileSync(join(holder.sandbox?.cwd ?? "", "notes.txt"), "changed in turn 2\n");
      return textReply("reply " + String(index));
    });
    holder.sandbox = sandbox;
    try {
      writeFileSync(join(sandbox.cwd, "notes.txt"), "original\n");
      const second = "aaaaaaaa-0000-4000-8000-000000000002";
      const preview = { type: "control_request", request_id: "rf-1", request: { subtype: "rewind_files", user_message_id: second, dry_run: true } };
      const run = await runService(sandbox, [], [userRow("first question"), userRow("second question", second), preview, userRow("/rewind 2"), userRow("third question")]);
      const response = run.rows.find((row) => row["type"] === "control_response");
      const output = run.rows.find((row) => row["subtype"] === "local_command_output");

      expect(run.code).toBe(0);
      expect(response?.["response"]).toMatchObject({ subtype: "success", response: { canRewind: true, filesChanged: [join(realpathSync(sandbox.cwd), "notes.txt")] } });
      expect(String(output?.["content"])).toContain("Conversation rewound to before turn 2");
      expect(readFileSync(join(sandbox.cwd, "notes.txt"), "utf8")).toBe("original\n");
      expect(messageTexts(sandbox.gateway.bodies[2] ?? {})).toEqual(["user: first question", "assistant: reply 1", "user: third question"]);
    } finally {
      sandbox.close();
    }
  }, 120_000);

  test("/rename in service mode appends a custom-title row that names the session resumed in the terminal", async () => {
    const sandbox = openSandbox();
    try {
      await runService(sandbox, [], [userRow("first question"), userRow("/rename build fixes")]);
      const id = sessionIds(sandbox)[0] ?? "";
      const run = await runTerminal(sandbox, ["--resume", id], ["/exit"]);

      expect(readJsonl(transcriptFile(sandbox, id)).find((row) => row["type"] === "custom-title")).toMatchObject({ customTitle: "build fixes", source: "user" });
      expect(screen(run.stdout)).toContain("Resumed session " + id + " (build fixes).");
    } finally {
      sandbox.close();
    }
  }, 120_000);

  test("print mode joins the message to the continuation of an interrupted turn in one request", async () => {
    const sandbox = openSandbox();
    try {
      const id = randomUUID();
      const dir = join(sandbox.sessionsRoot, id);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const base = { sessionId: id, timestamp: new Date().toISOString(), cwd: sandbox.cwd, version: "1.1.0", isSidechain: false };
      const start = { ...base, type: "system", subtype: "session_start", uuid: "e0", parentUuid: null, isMeta: true, transition: "new", model: "danaco-haiku-4-5" };
      const prompt = { ...base, type: "user", uuid: "e1", parentUuid: "e0", turn: 1, origin: { kind: "human" }, message: { role: "user", content: "run the tool" } };
      const usage = { input_tokens: 1, output_tokens: 1 };
      const call = { ...base, type: "assistant", uuid: "e2", parentUuid: "e1", message: { id: "m0", type: "message", role: "assistant", model: "m", content: [{ type: "tool_use", id: "toolu_lost", name: "Read", input: {} }], stop_reason: "tool_use", stop_sequence: null, usage } };
      writeFileSync(join(dir, "transcript.jsonl"), [start, prompt, call].map((row) => JSON.stringify(row) + "\n").join(""), { mode: 0o600 });
      const run = await runCli(sandbox, ["--resume", id, "-p", "go on"]);

      expect(run.code).toBe(0);
      expect(sandbox.gateway.bodies).toHaveLength(1);
      expect(messageTexts(sandbox.gateway.bodies[0] ?? {}).at(-1)).toBe("user: tool_result | " + "Continue from where you left off." + " | go on");
    } finally {
      sandbox.close();
    }
  }, 120_000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
