// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/remote-resume.test.ts
// Responsibility:   Testy wznawiania agentów zdalnych: ponawianie po utracie połączenia z kontynuacją sesji Code CLI, ponowne przekazanie wiadomości bez odpowiedzi, wyczerpanie liczby wznowień, brak ponawiania błędów konfiguracji oraz przekazanie izolacji zdalnej przy ponownym uruchomieniu agenta poleceniem sterującym.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { agentVerbBackend } from "@danaco-code-cli/engine/tools/agents/control.ts";
import type { ControlDeps } from "@danaco-code-cli/engine/tools/agents/control.ts";
import { runAgent as runBackgroundAgent, runnerEnvironment } from "@danaco-code-cli/engine/tools/agents/runner.ts";
import { runtimeOf } from "@danaco-code-cli/engine/tools/agents/common.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { LOCAL_DESCRIPTOR, localFs } from "@danaco-code-cli/engine/transport/index.ts";
import type { ExecutionTransport } from "@danaco-code-cli/engine/transport/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { TASK, applyEnv, makeContext, makeTestEnv, sessionStore } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

const SESSION = "session-resume";
const AGENT_RUN_MARKER = "--session-id";
const RESUME_MARKER = "'--resume'";
const REMOTE_TARGET = { DANACO_CODE_CLI_AGENT_REMOTE_ENABLE: "true", DANACO_CODE_CLI_REMOTE_TARGET: "ssh", DANACO_CODE_CLI_REMOTE_SSH_HOST: "build.example", DANACO_CODE_CLI_REMOTE_SSH_USER: "ci" };

let env: AgentsTestEnv;

beforeEach(() => {
  env = makeTestEnv();
});
afterEach(() => {
  env.cleanup();
});

/**
 * Host zastępczy: pierwsze `drops` uruchomienia agenta przerywają połączenie po zdarzeniu inicjującym
 * sesję, kolejne kończą turę wynikiem. Rejestruje polecenia i wejście każdego uruchomienia.
 */
function droppingHost(drops: number): { host: ExecutionTransport; commands: string[]; stdin: string[] } {
  const commands: string[] = [];
  const stdin: string[] = [];
  let runs = 0;
  const host: ExecutionTransport = {
    kind: "local", descriptor: LOCAL_DESCRIPTOR, fs: localFs,
    async spawn(request) {
      const command = request.argv.at(-1) ?? "";
      commands.push(command);
      const base = { signal: null, timedOut: false, durationMs: 1 };
      if (command.includes("'--version'")) return { ...base, exitCode: 0, stdout: "danaco-code 1.0.0\n", stderr: "" };
      if (!command.includes(AGENT_RUN_MARKER) && !command.includes(RESUME_MARKER)) return { ...base, exitCode: 0, stdout: "", stderr: "" };
      runs += 1;
      stdin.push(request.stdin ?? "");
      request.onLine?.("stdout", JSON.stringify({ type: "system", subtype: "init", session_id: "remote-cli-session" }));
      if (runs <= drops) return { ...base, exitCode: 255, stdout: "", stderr: "connection reset" };
      request.onLine?.("stdout", JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Remote result after " + String(runs) + " runs", total_cost_usd: 0.02 }));
      return { ...base, exitCode: 0, stdout: "", stderr: "" };
    },
    async close(): Promise<void> {
      return;
    },
  };
  return { host, commands, stdin };
}

/** Zapisuje wpis agenta zdalnego z zadaniem w skrzynce i zwraca katalog agenta. */
function seedRemoteAgent(overrides: Partial<AgentRecord> = {}): string {
  const store = sessionStore(SESSION);
  store.save({
    number: 1, id: "remote-agent-1", session: SESSION, type: "ogolny", model: "", description: "remote", task: TASK, state: "starting",
    startedAt: "2026-11-18T10:00:00Z", endedAt: null, systemAccount: "tester", modelAccount: null, workingDirectory: "/tmp", lastStep: "",
    result: "", error: "", turns: 0, runnerPid: null, processPid: null, role: "", roleName: "", effort: "", maxTurns: 0, budgetUsd: 0,
    writeScope: [], worktree: false, remote: true, totalCostUsd: 0, notify: "finish", resumes: 0, cliSession: "", cliSessionCreated: false,
    channelKey: "abcd", lastRequest: null, ...overrides,
  });
  store.appendMessage(1, "main", TASK, Date.now());
  return store.agentDir(1);
}

/** Środowisko procesu agenta zdalnego z konfiguracją celu i dodatkowymi zmiennymi. */
function runnerEnv(extra: Record<string, string> = {}): Record<string, string> {
  return runnerEnvironment({ ...env.env, ...REMOTE_TARGET, ...extra }, true);
}

test("utrata połączenia w trakcie tury jest wznawiana z kontynuacją sesji i ponownym przekazaniem zadania", async () => {
  const directory = seedRemoteAgent();
  const { host, commands, stdin } = droppingHost(2);
  const code = await runBackgroundAgent(directory, runnerEnv(), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(0);
  expect(stored.state).toBe("ready");
  expect(stored.result).toBe("Remote result after 3 runs");
  expect(stored.remoteState).toMatchObject({ stage: "finished", reconnects: 2, lastError: "connection to the remote target failed: connection reset" });
  expect(stored.remoteState?.target).toBe("ci@build.example:22");
  expect(stored.remoteState?.binaryPath).toContain("danaco-code");
  const runCommands = commands.filter((command) => command.includes(AGENT_RUN_MARKER) || command.includes(RESUME_MARKER));
  expect(runCommands).toHaveLength(3);
  expect(runCommands[0]).toContain(AGENT_RUN_MARKER);
  expect(runCommands[1]).toContain(RESUME_MARKER);
  expect(runCommands[1]).toContain("remote-cli-session");
  for (const input of stdin) expect(input).toContain(TASK);
  expect(stdin.every((input) => input.trim().split("\n").length === 1)).toBe(true);
});

test("po wyczerpaniu liczby wznowień agent przechodzi w stan błędu z etapem niepowodzenia", async () => {
  const directory = seedRemoteAgent();
  const { host, commands } = droppingHost(10);
  const code = await runBackgroundAgent(directory, runnerEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RESUME_MAX: "2" }), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(1);
  expect(stored.state).toBe("error");
  expect(stored.error).toContain("connection to the remote target failed");
  expect(stored.remoteState).toMatchObject({ stage: "failed", reconnects: 2 });
  expect(commands.filter((command) => command.includes(AGENT_RUN_MARKER) || command.includes(RESUME_MARKER))).toHaveLength(3);
});

test("wartość zerowa wyłącza wznowienia połączenia", async () => {
  const directory = seedRemoteAgent();
  const { host, commands } = droppingHost(1);
  const code = await runBackgroundAgent(directory, runnerEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_REMOTE_RESUME_MAX: "0" }), systemClock, { host });
  expect(code).toBe(1);
  expect(sessionStore(SESSION).load(1, Date.now()).remoteState?.reconnects).toBe(0);
  expect(commands.filter((command) => command.includes(AGENT_RUN_MARKER))).toHaveLength(1);
});

test("błąd konfiguracji celu nie jest ponawiany", async () => {
  const directory = seedRemoteAgent();
  const { host, commands } = droppingHost(0);
  const code = await runBackgroundAgent(directory, runnerEnv({ DANACO_CODE_CLI_REMOTE_TARGET: "local" }), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(1);
  expect(stored.error).toContain("TargetUnavailableError");
  expect(stored.remoteState?.reconnects ?? 0).toBe(0);
  expect(commands).toHaveLength(0);
});

test("ponowne uruchomienie agenta zdalnego poleceniem sterującym przekazuje izolację zdalną", async () => {
  applyEnv(REMOTE_TARGET);
  seedRemoteAgent({ state: "error", runnerPid: null, endedAt: "2026-11-18T10:05:00Z", cliSession: "remote-cli-session", cliSessionCreated: true });
  const launched: { directory: string; remote: boolean | undefined }[] = [];
  const deps: ControlDeps = {
    launch: (directory, _env, remote) => {
      launched.push({ directory, remote });
      return process.pid;
    },
    killGroup: () => undefined,
    stop: async () => undefined,
  };
  const context = makeContext(SESSION);
  const backend = agentVerbBackend(runtimeOf(context), systemClock, deps);
  const target = backend.resolve("1");
  expect(target).toBeDefined();
  await backend.respawn(target as NonNullable<typeof target>);
  expect(launched).toEqual([{ directory: sessionStore(SESSION).agentDir(1), remote: true }]);
  const stored = sessionStore(SESSION).peek(1);
  expect(stored).toMatchObject({ state: "working", resumes: 1, cliSession: "remote-cli-session" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
