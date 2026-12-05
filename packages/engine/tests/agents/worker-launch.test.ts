// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/worker-launch.test.ts
// Responsibility:   Testy uruchamiania i ponownego uruchamiania procesu roboczego: argumenty, zlecenie do rejestru, komunikaty, rozpoznanie błędów uruchomienia, bramka ponownego uruchomienia i wstrzymanie zmiany kluczy gniazd.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  bootsViaResume,
  buildWorkerArgs,
  cappedDispatch,
  classifySpawnFailure,
  crashedAgainNotice,
  declaredResume,
  dimNotice,
  outcomeFromDisk,
  rekeyHold,
  respawnGate,
  restartingSoonNotice,
  resumeConflict,
  stripPlacementFlags,
} from "@danaco-code-cli/engine/agents/worker-launch.ts";
import type {
  RespawnGateFacts,
  RespawnLimits,
  ResumePlan,
  SpawnFailure,
} from "@danaco-code-cli/engine/agents/worker-launch.ts";
import type { Dispatch } from "@danaco-code-cli/engine/agents/daemon-protocol.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";

const BASE: Dispatch = {
  proto: 1,
  short: "abcd1234",
  sessionId: "session-1",
  createdAt: 1,
  source: "fleet",
  cwd: "/work",
  launch: { mode: "prompt", args: ["--print", "hello"] },
  env: {},
  isolation: "none",
  respawnFlags: [],
};

const LIMITS: RespawnLimits = { settledRestartLimit: 3, probeMs: 3000, backoffMs: 10000 };

function plan(partial: Partial<ResumePlan>): ResumePlan {
  return {
    attempt: 1,
    hasMessages: false,
    sessionId: "session-1",
    transcriptPath: undefined,
    respawnFlags: [],
    ...partial,
  };
}

function job(partial: Partial<JobState>): JobState {
  return {
    state: "done",
    detail: "",
    tempo: "idle",
    template: "bg",
    respawnFlags: [],
    intent: "task",
    sessionId: "s",
    cwd: "/work",
    backend: "daemon",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    firstTerminalAt: null,
    inFlight: { tasks: 0, queued: 0, kinds: [] },
    ...partial,
  };
}

function gate(partial: Partial<RespawnGateFacts>): RespawnGateFacts {
  return {
    probeOnly: false,
    revivalGuard: true,
    strictReadOk: true,
    job: undefined,
    lastExitOwnCrash: false,
    lastExitExternalStop: false,
    settledCrashRestart: true,
    heldOnGateway: false,
    heldOnSignIn: false,
    attachers: 0,
    pinned: false,
    attempt: 2,
    workerReady: true,
    crashFollowUp: undefined,
    ...partial,
  };
}

test("placement flags are removed together with their separate value", () => {
  const args = ["--pool", "x", "--environment=y", "--keep", "--", "--pool", "z"];
  expect(stripPlacementFlags(args)).toEqual(["--keep", "--", "--pool", "z"]);
  expect(stripPlacementFlags(["--pool", "--next"])).toEqual(["--next"]);
});

test("a command worker takes its own arguments unchanged", () => {
  const exec: Dispatch = { ...BASE, launch: { mode: "exec", cmd: "ls", args: ["-la"] } };
  expect(buildWorkerArgs(exec, plan({ attempt: 3, hasMessages: true }))).toEqual(["-la"]);
});

test("a later attempt resumes a saved transcript, otherwise starts a new session id", () => {
  const resumed = plan({ attempt: 2, hasMessages: true, transcriptPath: "/t.jsonl" });
  expect(buildWorkerArgs(BASE, resumed)).toEqual(["--resume", "/t.jsonl"]);
  const changed = plan({ attempt: 2, sessionId: "session-2", respawnFlags: ["--x"] });
  expect(buildWorkerArgs(BASE, changed)).toEqual(["--session-id", "session-2", "--x"]);
});

test("a respawn resumes the transcript.jsonl of the session directory and a forking dispatch names the new session", () => {
  const transcript = "/users/tester/.danaco/sessions/0b7c3f4e-8f61-4c1e-9a55-2d7c1f0a9b13/transcript.jsonl";
  const respawned = plan({ attempt: 2, hasMessages: true, sessionId: "0b7c3f4e-8f61-4c1e-9a55-2d7c1f0a9b13", transcriptPath: transcript });
  expect(buildWorkerArgs(BASE, respawned)).toEqual(["--resume", transcript]);
  const launch = { mode: "resume" as const, sessionId: "0b7c3f4e-8f61-4c1e-9a55-2d7c1f0a9b13", transcriptPath: transcript, fork: true, flagArgs: [] };
  expect(buildWorkerArgs({ ...BASE, launch }, plan({}))).toEqual(["--session-id", "session-1", "--fork-session", "--resume", transcript]);
  expect(buildWorkerArgs({ ...BASE, launch: { ...launch, fork: false } }, plan({}))).toEqual(["--resume", transcript]);
});

test("a respawn that would resume a transcript held by a live process is refused with resume_session_live_elsewhere", () => {
  const held = plan({ attempt: 2, hasMessages: true, transcriptPath: "/t.jsonl", holderPid: 4242 });
  expect(resumeConflict(BASE, held)).toEqual({
    errorCode: "resume_session_live_elsewhere",
    error: "This conversation is already open in another running Danaco Code session — use that one, or close it and try again",
    holderPid: 4242,
  });
  expect(resumeConflict(BASE, plan({ attempt: 2, hasMessages: true, transcriptPath: "/t.jsonl" }))).toBeUndefined();
  expect(resumeConflict(BASE, { ...held, attempt: 1 })).toBeUndefined();
  expect(resumeConflict(BASE, { ...held, hasMessages: false })).toBeUndefined();
  expect(resumeConflict({ ...BASE, launch: { mode: "exec", cmd: "ls", args: [] } }, held)).toBeUndefined();
});

test("a first attempt uses the prompt arguments or the resume declaration of the dispatch", () => {
  expect(buildWorkerArgs(BASE, plan({}))).toEqual(["--print", "hello"]);
  const resume: Dispatch = {
    ...BASE,
    launch: { mode: "resume", sessionId: "old", fork: true, flagArgs: ["--pool", "p", "--k"] },
  };
  expect(buildWorkerArgs(resume, plan({}))).toEqual([
    "--session-id",
    "session-1",
    "--fork-session",
    "--resume",
    "old",
    "--k",
  ]);
});

test("boot via resume follows the declaration on a first attempt and the flag afterwards", () => {
  const launch = { mode: "prompt" as const, args: [], restoresTranscript: true };
  const declared: Dispatch = { ...BASE, launch };
  expect(bootsViaResume(declared, plan({}), [])).toBe(true);
  const later = plan({ attempt: 2, hasMessages: true });
  expect(bootsViaResume(BASE, later, ["--resume", "x"])).toBe(true);
  expect(bootsViaResume(BASE, later, [])).toBe(false);
  expect(declaredResume(BASE)).toBe(false);
});

test("the stored dispatch drops volatile fields, secrets and overlong strings", () => {
  const dispatch: Dispatch = {
    ...BASE,
    env: { PATH: "/bin", TOKEN: "secret", NOTE: "x".repeat(20) },
    gatewayRouted: true,
    attachStallRespawns: 1,
  };
  const stored = cappedDispatch(dispatch, 10, ["TOKEN"]);
  expect(stored.gatewayRouted).toBeUndefined();
  expect(stored.attachStallRespawns).toBeUndefined();
  expect(stored.env.TOKEN).toBeUndefined();
  expect(stored.env.NOTE).toBe("x".repeat(10));
  expect(stored.env.PATH).toBe("/bin");
});

test("notices carry the documented wording", () => {
  expect(restartingSoonNotice(10000)).toBe(
    "restarting this session in 10 seconds — anything typed before then is lost",
  );
  expect(crashedAgainNotice(2)).toBe(
    "not restarted — this session crashed again after 2 restarts (the conversation is saved)",
  );
  expect(dimNotice("x")).toBe("\r\n\u001b[2m[x]\u001b[0m\r\n");
});

test("a missing file with a missing working directory means the directory is gone", () => {
  const failure: SpawnFailure = {
    code: "ENOENT",
    message: "m",
    launcher: undefined,
    exec: false,
    command: "",
    cwdExists: false,
    binaryGone: false,
  };
  expect(classifySpawnFailure(failure)).toEqual({ kind: "cwd-gone" });
  const present = { ...failure, cwdExists: true, exec: true, command: "tool" };
  expect(classifySpawnFailure(present)).toEqual({
    kind: "crashed",
    detail: "tool: command not found",
  });
});

test("a denied launcher is a crash and any other error leads to a respawn", () => {
  const failure: SpawnFailure = {
    code: "EACCES",
    message: "boom",
    launcher: "/wrap",
    exec: false,
    command: "",
    cwdExists: true,
    binaryGone: false,
  };
  expect(classifySpawnFailure(failure)).toEqual({
    kind: "crashed",
    detail: "launcher `/wrap` could not be executed (EACCES)",
  });
  expect(classifySpawnFailure({ ...failure, code: "EMFILE", launcher: undefined })).toEqual({
    kind: "respawn",
    detail: "boom",
  });
});

test("the disk state maps to the worker outcome", () => {
  expect(outcomeFromDisk({ state: "done" })).toBe("done");
  expect(outcomeFromDisk({ state: "failed" })).toBe("failed");
  expect(outcomeFromDisk({ state: "stopped" })).toBe("killed");
});

test("a session settled on disk is not restarted and settles as the disk says", () => {
  const step = respawnGate(gate({ job: job({ state: "done" }) }), LIMITS);
  expect(step.kind).toBe("settle-on-disk");
  const probe = respawnGate(gate({ probeOnly: true, job: job({ state: "done" }) }), LIMITS);
  expect(probe).toEqual({
    kind: "notice",
    notice: "not restarted — this session was idle (the conversation is saved)",
    probeAgainMs: 3000,
  });
});

test("a settled session that crashed on its own while pinned is restarted within the limit", () => {
  const facts = gate({
    job: job({ state: "done" }),
    lastExitOwnCrash: true,
    pinned: true,
    attempt: 2,
  });
  const step = respawnGate(facts, LIMITS);
  expect(step.kind).toBe("spawn");
  const over = respawnGate({ ...facts, attempt: 5 }, LIMITS);
  expect(over.kind).toBe("settle-on-disk");
});

test("an interactive session stopped by an external signal ends as stopped", () => {
  const interactive = job({ state: "working", tempo: "active", interactiveLineage: true });
  const step = respawnGate(gate({ job: interactive, lastExitExternalStop: true }), LIMITS);
  expect(step).toEqual({
    kind: "settle",
    outcome: "killed",
    state: "stopped",
    detail: "stopped by an external signal",
  });
});

test("a session held on sign-in ends as crashed instead of restarting", () => {
  const step = respawnGate(gate({ heldOnSignIn: true }), LIMITS);
  expect(step.kind).toBe("settle");
  if (step.kind !== "settle") return;
  expect(step.outcome).toBe("crashed");
});

test("an ordinary crash only announces the restart when probing and spawns otherwise", () => {
  const live = job({ state: "working", tempo: "active" });
  const probe = respawnGate(gate({ probeOnly: true, job: live }), LIMITS);
  expect(probe.kind).toBe("notice");
  expect(respawnGate(gate({ job: live }), LIMITS).kind).toBe("spawn");
});

test("re-keying is held for a working or busy worker and skipped for a settled one", () => {
  expect(rekeyHold(job({ state: "working", tempo: "active" }), "pty-auth-required")).toBe("active");
  expect(rekeyHold(job({}), "missing-at-adopt")).toBe("settled");
  expect(rekeyHold(job({}), "pty-auth-required")).toBeNull();
  expect(rekeyHold(null, "pty-auth-required")).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
