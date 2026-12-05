// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/remote-queue.test.ts
// Responsibility:   Testy limitów, kolejki i stanu agentów zdalnych: rozstrzyganie przyjęcia, wznawianie agentów z kolejki w kolejności zgłoszeń, zajęcie agenta przez jeden proces, zatrzymanie agenta oczekującego, utrwalenie stanu zdalnego oraz prezentacja kolejki w opisie agenta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { agentDescription } from "@danaco-code-cli/engine/tools/agents/describe.ts";
import { launch } from "@danaco-code-cli/engine/tools/agents/start.ts";
import type { StartParameters } from "@danaco-code-cli/engine/tools/agents/start.ts";
import { stopRecord } from "@danaco-code-cli/engine/tools/agents/stop.ts";
import { runtimeOf } from "@danaco-code-cli/engine/tools/agents/common.ts";
import { promoteQueued, queuePosition, remoteAdmission } from "@danaco-code-cli/engine/tools/agents/remote-queue.ts";
import { runAgent as runBackgroundAgent, runnerEnvironment } from "@danaco-code-cli/engine/tools/agents/runner.ts";
import { FILES, fromDisk, toDisk } from "@danaco-code-cli/engine/tools/agents/store.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { LOCAL_DESCRIPTOR, localFs } from "@danaco-code-cli/engine/transport/index.ts";
import type { ExecutionTransport } from "@danaco-code-cli/engine/transport/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { TASK, applyEnv, makeContext, makeTestEnv, sessionStore } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

const SESSION = "session-queue";
const REMOTE_TARGET = { DANACO_CODE_CLI_AGENT_REMOTE_ENABLE: "true", DANACO_CODE_CLI_REMOTE_TARGET: "ssh", DANACO_CODE_CLI_REMOTE_SSH_HOST: "build.example", DANACO_CODE_CLI_REMOTE_SSH_USER: "ci" };

let env: AgentsTestEnv;

beforeEach(() => {
  env = makeTestEnv();
});
afterEach(() => {
  env.cleanup();
});

/** Buduje wpis agenta zdalnego albo lokalnego z nadpisanymi polami. */
function record(number: number, overrides: Partial<AgentRecord> = {}): AgentRecord {
  return {
    number, id: "agent-" + String(number), session: SESSION, type: "ogolny", model: "", description: "agent " + String(number), task: TASK, state: "working",
    startedAt: "2026-11-18T10:00:00Z", endedAt: null, systemAccount: "tester", modelAccount: null, workingDirectory: "/tmp", lastStep: "",
    result: "", error: "", turns: 0, runnerPid: process.pid, processPid: null, role: "", roleName: "", effort: "", maxTurns: 0, budgetUsd: 0,
    writeScope: [], worktree: false, remote: true, totalCostUsd: 0, notify: "finish", resumes: 0, cliSession: "", cliSessionCreated: false,
    channelKey: "abcd", lastRequest: null, ...overrides,
  };
}

/** Zapisuje agenta oczekującego w kolejce wraz ze skrzynką i zapisanym środowiskiem. */
function seedQueued(number: number): void {
  const store = sessionStore(SESSION);
  store.save(record(number, { state: "queued", runnerPid: null }));
  store.appendMessage(number, "main", TASK, Date.now());
}

/** Parametry uruchomienia agenta zdalnego. */
function remoteParameters(): StartParameters {
  return { task: TASK, description: "", type: "ogolny", notify: "finish", role: "", model: "", effort: "", directory: "/tmp", maxTurns: 0, budgetUsd: 0, writeScope: [], worktree: false, remote: true };
}

test("przyjęcie agenta zdalnego: start, kolejka albo odrzucenie zależnie od limitów", () => {
  expect(env.settings.REMOTE_RUNNING_LIMIT).toBe(2);
  const open = [record(1)];
  expect(remoteAdmission(open, env.settings)).toEqual({ decision: "start" });
  const busy = [record(1), record(2)];
  expect(remoteAdmission(busy, env.settings)).toEqual({ decision: "queue", position: 1 });
  expect(remoteAdmission([...busy, record(3, { state: "queued", runnerPid: null })], env.settings)).toEqual({ decision: "queue", position: 2 });
});

test("agent lokalny nie zajmuje miejsca limitu zdalnego, a limit zerowy wyłącza ograniczenie", () => {
  const local = [record(1, { remote: false }), record(2, { remote: false }), record(3, { remote: false })];
  expect(remoteAdmission(local, env.settings).decision).toBe("start");
  const unlimited = { ...env.settings, REMOTE_RUNNING_LIMIT: 0 };
  expect(remoteAdmission([record(1), record(2), record(3)], unlimited).decision).toBe("start");
});

test("nowy agent nie wyprzedza kolejki, a pełna kolejka albo jej brak kończą się odrzuceniem", () => {
  const waiting = [record(1, { state: "queued", runnerPid: null })];
  expect(remoteAdmission(waiting, env.settings)).toEqual({ decision: "queue", position: 2 });
  const full = { ...env.settings, REMOTE_QUEUE_LIMIT: 1 };
  const rejected = remoteAdmission(waiting, full);
  expect(rejected.decision).toBe("reject");
  expect(rejected.message).toContain("queue is full");
  const noQueue = { ...env.settings, REMOTE_QUEUE_LIMIT: 0, REMOTE_RUNNING_LIMIT: 1 };
  const refused = remoteAdmission([record(1)], noQueue);
  expect(refused.decision).toBe("reject");
  expect(refused.message).toContain("concurrently working remote agents");
});

test("wznawianie z kolejki zachowuje kolejność zgłoszeń i szanuje limit współbieżności", () => {
  const store = sessionStore(SESSION);
  store.save(record(1));
  store.save(record(2));
  seedQueued(3);
  seedQueued(4);
  const started: string[] = [];
  const spawn = (directory: string): number => {
    started.push(directory);
    return process.pid;
  };
  expect(promoteQueued(store, env.settings, Date.now(), spawn)).toEqual([]);
  store.save(record(1, { state: "finished", runnerPid: null }));
  expect(promoteQueued(store, env.settings, Date.now(), spawn)).toEqual([3]);
  expect(started).toEqual([store.agentDir(3)]);
  expect(store.peek(3)).toMatchObject({ state: "starting", runnerPid: process.pid });
  expect(store.peek(4)?.state).toBe("queued");
  expect(promoteQueued(store, env.settings, Date.now(), spawn)).toEqual([]);
  store.save(record(2, { state: "finished", runnerPid: null }));
  expect(promoteQueued(store, env.settings, Date.now(), spawn)).toEqual([4]);
});

test("agenta z kolejki może zająć tylko jeden proces, a niepowodzenie uruchomienia daje stan błędu", () => {
  const store = sessionStore(SESSION);
  const unlimited = { ...env.settings, REMOTE_RUNNING_LIMIT: 0 };
  let launches = 0;
  const spawn = (): number => {
    launches += 1;
    return process.pid;
  };
  seedQueued(1);
  expect(promoteQueued(store, unlimited, Date.now(), spawn)).toEqual([1]);
  expect(existsSync(join(store.agentDir(1), FILES.dequeued))).toBe(true);
  store.save(record(1, { state: "queued", runnerPid: null }));
  expect(promoteQueued(store, unlimited, Date.now(), spawn)).toEqual([]);
  expect(launches).toBe(1);
  seedQueued(2);
  const failed = promoteQueued(store, unlimited, Date.now(), () => {
    throw new Error("no process");
  });
  expect(failed).toEqual([]);
  expect(store.peek(2)).toMatchObject({ state: "error" });
  expect(store.peek(2)?.error).toContain("no process");
});

test("uruchomienie ponad limitem trafia do kolejki bez uruchamiania procesu i zapisuje stan zdalny", () => {
  applyEnv(REMOTE_TARGET);
  const store = sessionStore(SESSION);
  store.save(record(1));
  store.save(record(2));
  const runtime = runtimeOf(makeContext(SESSION));
  const queued = launch(runtime, remoteParameters(), Date.now());
  expect(queued.state).toBe("queued");
  expect(queued.runnerPid).toBeNull();
  expect(queued.remoteState).toMatchObject({ stage: "queued", target: "ci@build.example:22", reconnects: 0 });
  expect(existsSync(join(store.agentDir(queued.number), FILES.environment))).toBe(true);
  expect(store.hasPendingMessage(queued.number)).toBe(true);
  expect(queuePosition(store.all(Date.now()), queued.number)).toBe(1);
  const text = agentDescription(queued, store, env.settings, Date.now(), { withResult: false });
  expect(text).toContain("state: queued (waiting for a remote slot)");
  expect(text).toContain("remote: ci@build.example:22 | stage: queued");
});

test("uruchomienie odrzucone przy pełnej kolejce zgłasza błąd limitu", () => {
  applyEnv({ ...REMOTE_TARGET, DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RUNNING_LIMIT: "1", DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_QUEUE_LIMIT: "0" });
  sessionStore(SESSION).save(record(1));
  const runtime = runtimeOf(makeContext(SESSION));
  expect(() => launch(runtime, remoteParameters(), Date.now())).toThrow("concurrently working remote agents");
});

test("zatrzymanie agenta oczekującego w kolejce oznacza go jako zatrzymanego i usuwa wiadomość oczekującą", async () => {
  applyEnv(REMOTE_TARGET);
  seedQueued(1);
  const store = sessionStore(SESSION);
  const stopped = await stopRecord(runtimeOf(makeContext(SESSION)), 1, makeContext(SESSION));
  expect(stopped.state).toBe("stopped");
  expect(stopped.endedAt).not.toBeNull();
  expect(store.hasPendingMessage(1)).toBe(false);
  expect(promoteQueued(store, env.settings, Date.now(), () => process.pid)).toEqual([]);
});

test("stan zdalny i stan kolejki przechodzą przez zapis na dysku, a wpis lokalny go nie zawiera", () => {
  const remote = record(1, {
    state: "queued", runnerPid: null,
    remoteState: { target: "ci@build.example:22", stage: "reconnecting", binaryPath: ".danaco-code/bin/danaco-code", reconnects: 2, lastError: "connection reset", updatedAt: "2026-11-18T10:00:00Z" },
  });
  const raw = toDisk(remote);
  expect(raw["stan"]).toBe("w_kolejce");
  expect(fromDisk(raw)).toEqual(remote);
  const local = record(2, { remote: false });
  expect(toDisk(local)["zdalny"]).toBeUndefined();
  expect(fromDisk(toDisk(local)).remoteState).toBeUndefined();
  expect(fromDisk({ ...raw, zdalny: { cel: "x", etap: "nieznany" } }).remoteState?.stage).toBe("connecting");
});

test("zakończenie agenta zdalnego uruchamia wznowienie agentów z kolejki", async () => {
  applyEnv(REMOTE_TARGET);
  const store = sessionStore(SESSION);
  store.save(record(1, { state: "starting", runnerPid: null }));
  store.appendMessage(1, "main", TASK, Date.now());
  seedQueued(2);
  const host: ExecutionTransport = {
    kind: "local", descriptor: LOCAL_DESCRIPTOR, fs: localFs,
    async spawn(request) {
      const command = request.argv.at(-1) ?? "";
      const base = { signal: null, timedOut: false, stderr: "", durationMs: 1 };
      if (command.includes("'--version'")) return { ...base, exitCode: 0, stdout: "danaco-code 1.0.0\n" };
      if (!command.includes("--session-id")) return { ...base, exitCode: 0, stdout: "" };
      request.onLine?.("stdout", JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "done", total_cost_usd: 0 }));
      return { ...base, exitCode: 0, stdout: "" };
    },
    async close(): Promise<void> {
      return;
    },
  };
  const code = await runBackgroundAgent(store.agentDir(1), runnerEnvironment({ ...env.env, ...REMOTE_TARGET }, true), systemClock, { host });
  expect(code).toBe(0);
  expect(store.peek(1)?.remoteState?.stage).toBe("finished");
  expect(store.peek(2)?.state).toBe("error");
  expect(store.peek(2)?.error).toContain("saved environment of the agent is missing");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
