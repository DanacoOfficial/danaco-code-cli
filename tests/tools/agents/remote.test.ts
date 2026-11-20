// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy izolacji zdalnej agentów: rozstrzyganie celu z konfiguracji DANACO_REMOTE_*, jawne błędy przy
// braku celu albo wyłączeniu funkcji, przekazanie flagi izolacji do wpisu agenta oraz przebieg agenta
// uruchamianego przez transport SSH wraz z prowisjonowaniem, zatrzymaniem i błędami połączenia.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runAgent as runToolAgent } from "../../../src/tools/agents/agent-tool.ts";
import type { AgentToolDeps } from "../../../src/tools/agents/agent-tool.ts";
import { toStartParameters } from "../../../src/tools/agents/launcher.ts";
import { describeRemoteTarget, openRemoteSession, remoteEnvironment, resolveRemoteExecution } from "../../../src/tools/agents/remote.ts";
import { runAgent as runBackgroundAgent, runnerEnvironment } from "../../../src/tools/agents/runner.ts";
import { FILES } from "../../../src/tools/agents/store.ts";
import type { AgentRecord } from "../../../src/tools/agents/store.ts";
import { runtimeOf } from "../../../src/tools/agents/common.ts";
import { LOCAL_DESCRIPTOR, localFs } from "../../../src/transport/index.ts";
import type { ExecutionTransport, SpawnOutcome, SpawnRequest } from "../../../src/transport/index.ts";
import { systemClock } from "../../../src/shared/index.ts";
import type { AgentSpec } from "../../../src/agents/types.ts";
import type { AgentLauncher, AgentToolInput } from "../../../src/agents/shared-types.ts";
import { TASK, applyEnv, makeContext, makeTestEnv, sessionStore } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

const PROMPT = "Inspect the repository tests and report the findings.";
const SESSION = "session-remote";
/** Argument obecny wyłącznie w poleceniu uruchamiającym agenta, a nieobecny w odczycie wersji i prowisjonowaniu. */
const AGENT_RUN_MARKER = "--session-id";
const REMOTE_TARGET = { DANACO_AGENT_REMOTE_ENABLE: "true", DANACO_REMOTE_TARGET: "ssh", DANACO_REMOTE_SSH_HOST: "build.example", DANACO_REMOTE_SSH_USER: "ci" };

let env: AgentsTestEnv;

beforeEach(() => {
  env = makeTestEnv();
});
afterEach(() => {
  env.cleanup();
});

/** Zachowanie hosta zastępczego udającego klienta SSH i Code CLI na hoście docelowym. */
interface HostScript {
  engineInstalled: boolean;
  connectionFails?: boolean;
  hang?: boolean;
}

/** Host zastępczy rejestrujący polecenia przekazywane klientowi SSH i odpowiadający zdarzeniami strumienia. */
function fakeHost(script: HostScript): { host: ExecutionTransport; commands: string[]; stdin: string[] } {
  const commands: string[] = [];
  const stdin: string[] = [];
  const host: ExecutionTransport = {
    kind: "local",
    descriptor: LOCAL_DESCRIPTOR,
    fs: localFs,
    async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
      const command = request.argv.at(-1) ?? "";
      commands.push(command);
      const base = { signal: null, timedOut: false, stderr: "", durationMs: 1 };
      if (script.connectionFails === true) return { ...base, exitCode: 255, stdout: "", stderr: "connection refused" };
      if (command.includes("'--version'")) return script.engineInstalled ? { ...base, exitCode: 0, stdout: "danaco-code 1.0.0\n" } : { ...base, exitCode: 127, stdout: "" };
      if (!command.includes(AGENT_RUN_MARKER)) return { ...base, exitCode: 0, stdout: "" };
      stdin.push(request.stdin ?? "");
      if (script.hang === true) {
        await new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve()));
        return { ...base, exitCode: null, signal: "SIGTERM", stdout: "" };
      }
      const text = String(JSON.parse((request.stdin ?? "").trim().split("\n")[0] ?? "{}").message?.content?.[0]?.text ?? "");
      request.onLine?.("stdout", JSON.stringify({ type: "system", subtype: "init", session_id: "remote-cli-session" }));
      request.onLine?.("stdout", JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "working on: " + text }] } }));
      request.onLine?.("stdout", JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Remote result: " + text, total_cost_usd: 0.02 }));
      return { ...base, exitCode: 0, stdout: "" };
    },
    async close(): Promise<void> {
      return;
    },
  };
  return { host, commands, stdin };
}

/** Zapisuje wpis agenta z izolacją zdalną i zadaniem w skrzynce; zwraca katalog agenta. */
function seedRemoteAgent(): string {
  const store = sessionStore(SESSION);
  const record: AgentRecord = {
    number: 1, id: "remote-agent-1", session: SESSION, type: "ogolny", model: "", description: "remote", task: TASK, state: "starting",
    startedAt: "2026-11-18T10:00:00Z", endedAt: null, systemAccount: "tester", modelAccount: null, workingDirectory: "/tmp", lastStep: "",
    result: "", error: "", turns: 0, runnerPid: null, processPid: null, role: "", roleName: "", effort: "", maxTurns: 0, budgetUsd: 0,
    writeScope: [], worktree: false, remote: true, totalCostUsd: 0, notify: "finish", resumes: 0, cliSession: "", cliSessionCreated: false,
    channelKey: "abcd", lastRequest: null,
  };
  store.save(record);
  store.appendMessage(1, "main", TASK, Date.now());
  return store.agentDir(1);
}

/** Środowisko procesu agenta zdalnego: lista dozwolona, grupa TOOLS_AGENTS i konfiguracja celu. */
function runnerEnv(extra: Record<string, string> = {}): Record<string, string> {
  return runnerEnvironment({ ...env.env, ...REMOTE_TARGET, ...extra }, true);
}

function recordingLauncher(): { launcher: AgentLauncher; specs: AgentSpec[]; inputs: AgentToolInput[] } {
  const specs: AgentSpec[] = [];
  const inputs: AgentToolInput[] = [];
  const launcher: AgentLauncher = {
    launchBackground: async (spec, input) => { specs.push(spec); inputs.push(input); return { agentId: "ag-remote", number: 3 }; },
    runSynchronous: async () => { throw new Error("synchronous launch is not expected"); },
  };
  return { launcher, specs, inputs };
}

test("resolveRemoteExecution keeps the explicit error when the feature is disabled", () => {
  expect(() => resolveRemoteExecution(REMOTE_TARGET, false)).toThrow("DANACO_AGENT_REMOTE_ENABLE=false");
});

test("resolveRemoteExecution reports an undefined target instead of degrading silently", () => {
  expect(() => resolveRemoteExecution({ DANACO_AGENT_REMOTE_ENABLE: "true" }, true)).toThrow("no remote execution target is defined");
});

test("resolveRemoteExecution reports an incomplete ssh target", () => {
  expect(() => resolveRemoteExecution({ DANACO_REMOTE_TARGET: "ssh" }, true)).toThrow("DANACO_REMOTE_SSH_HOST");
});

test("resolveRemoteExecution accepts a cloud target and labels targets without credentials", () => {
  const cloud = resolveRemoteExecution({ DANACO_REMOTE_TARGET: "cloud", DANACO_REMOTE_CLOUD_ENVIRONMENT: "linux", DANACO_REMOTE_CLOUD_ENVIRONMENT_ID: "env-7" }, true);
  expect(cloud.target.kind).toBe("cloud");
  expect(describeRemoteTarget({ DANACO_REMOTE_TARGET: "cloud", DANACO_REMOTE_CLOUD_ENVIRONMENT: "linux", DANACO_REMOTE_CLOUD_ENVIRONMENT_ID: "env-7" })).toBe("cloud:linux/env-7");
  expect(describeRemoteTarget({ ...REMOTE_TARGET, DANACO_REMOTE_SSH_KEY_FILE: "/secret/key" })).toBe("ci@build.example:22");
  expect(describeRemoteTarget({ DANACO_REMOTE_TARGET: "ssh" })).toBe("");
  expect(openRemoteSession({ DANACO_REMOTE_TARGET: "cloud" }).label).toBe("cloud:linux");
  expect(() => openRemoteSession({ DANACO_REMOTE_TARGET: "local" })).toThrow("SSH albo chmury");
});

test("the runner environment of a remote agent carries the gateway address required by the cloud transport", () => {
  const source = { PATH: "/bin", DANACO_API_GATEWAY_URL: "https://gateway.example", DANACO_AUTH_API_URL: "https://auth.example", DANACO_OTHER: "x" };
  expect(runnerEnvironment(source, true)["DANACO_API_GATEWAY_URL"]).toBe("https://gateway.example");
  expect(runnerEnvironment(source, true)["DANACO_AUTH_API_URL"]).toBe("https://auth.example");
  expect(runnerEnvironment(source, true)["DANACO_OTHER"]).toBeUndefined();
  expect(runnerEnvironment(source)["DANACO_API_GATEWAY_URL"]).toBeUndefined();
});

test("resolveRemoteExecution returns the ssh descriptor and the provisioning settings of the configured target", () => {
  const execution = resolveRemoteExecution({ ...REMOTE_TARGET, DANACO_REMOTE_SSH_PORT: "2222", DANACO_REMOTE_PROVISION_ENABLE: "true" }, true);
  const target = execution.target;
  if (target.kind !== "ssh") throw new Error("an ssh target was expected");
  expect(target.host).toBe("build.example");
  expect(target.port).toBe(2222);
  expect(target.user).toBe("ci");
  expect(execution.settings.provision.enable).toBe(true);
});

test("remoteEnvironment forwards product variables and drops host-bound target and agent group variables", () => {
  const out = remoteEnvironment({
    PATH: "/bin", HOME: "/h", DANACO_SUBAGENT: "1", DANACO_AGENT_NUMBER: "4", DANACO_REMOTE_SSH_HOST: "build.example", DANACO_TOOLS_AGENTS_CLI_COMMAND: "x",
  });
  expect(out).toEqual({ DANACO_SUBAGENT: "1", DANACO_AGENT_NUMBER: "4" });
});

test("runnerEnvironment passes the target configuration only to a remote agent", () => {
  const source = { PATH: "/bin", DANACO_REMOTE_TARGET: "ssh", DANACO_REMOTE_SSH_HOST: "build.example", SSH_AUTH_SOCK: "/run/agent.sock" };
  expect(runnerEnvironment(source)["DANACO_REMOTE_SSH_HOST"]).toBeUndefined();
  expect(runnerEnvironment(source, true)["DANACO_REMOTE_SSH_HOST"]).toBe("build.example");
  expect(runnerEnvironment(source)["SSH_AUTH_SOCK"]).toBe("/run/agent.sock");
});

test("the Agent tool launches a remote isolation agent through the launcher when a target is configured", async () => {
  applyEnv(REMOTE_TARGET);
  const { launcher, inputs } = recordingLauncher();
  const deps: AgentToolDeps = { launcher: () => launcher };
  const result = await runToolAgent({ prompt: PROMPT, isolation: "remote" }, makeContext("tool-remote"), deps);
  expect(result.isError).not.toBe(true);
  expect(inputs[0]?.isolation).toBe("remote");
});

test("the Agent tool refuses remote isolation with the explicit error when the target is missing or disabled", async () => {
  const { launcher, inputs } = recordingLauncher();
  const deps: AgentToolDeps = { launcher: () => launcher };
  await expect(runToolAgent({ prompt: PROMPT, isolation: "remote" }, makeContext("tool-remote"), deps)).rejects.toThrow("DANACO_AGENT_REMOTE_ENABLE=false");
  applyEnv({ DANACO_AGENT_REMOTE_ENABLE: "true" });
  await expect(runToolAgent({ prompt: PROMPT, isolation: "remote" }, makeContext("tool-remote"), deps)).rejects.toThrow("no remote execution target is defined");
  expect(inputs).toHaveLength(0);
});

test("toStartParameters marks remote isolation and never combines it with a local worktree", () => {
  const context = makeContext("params-remote");
  const runtime = runtimeOf(context);
  const spec: AgentSpec = { role: "executor", modelCode: "inherit", launchMode: "nested", isolation: "process", prompt: PROMPT };
  const base: AgentToolInput = { prompt: PROMPT, runMode: "background", fork: false, isolation: "remote", cwd: "/tmp", subagentType: "executor" };
  const remote = toStartParameters(spec, base, runtime, "/tmp");
  expect(remote.remote).toBe(true);
  expect(remote.worktree).toBe(false);
  const local = toStartParameters(spec, { ...base, isolation: "stdio" }, runtime, "/tmp");
  expect(local.remote).toBe(false);
  expect(local.worktree).toBe(true);
});

test("a remote agent runs Code CLI through the ssh transport instead of a local process", async () => {
  const directory = seedRemoteAgent();
  const { host, commands, stdin } = fakeHost({ engineInstalled: true });
  const code = await runBackgroundAgent(directory, runnerEnv(), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(0);
  expect(stored.state).toBe("ready");
  expect(stored.result).toBe("Remote result: " + TASK);
  expect(stored.cliSession).toBe("remote-cli-session");
  expect(stored.processPid).toBeNull();
  const agentCommand = commands.find((command) => command.includes(AGENT_RUN_MARKER)) ?? "";
  expect(agentCommand).toContain("exec '.danaco-code/bin/danaco-code'");
  expect(agentCommand).toContain("export DANACO_SUBAGENT='1'");
  expect(agentCommand).not.toContain("DANACO_REMOTE_");
  expect(agentCommand).not.toContain("DANACO_TOOLS_AGENTS_");
  expect(stdin[0]).toContain(TASK);
});

test("a remote agent provisions Code CLI on a fresh host before the first run", async () => {
  const directory = seedRemoteAgent();
  const { host, commands } = fakeHost({ engineInstalled: false });
  const source = join(env.root, "engine.bin");
  writeFileSync(source, "engine");
  let installed = false;
  const scripted: ExecutionTransport = {
    ...host,
    async spawn(request) {
      const command = request.argv.at(-1) ?? "";
      if (command.includes("base64 -d")) installed = true;
      if (command.includes("'--version'") && installed) return { exitCode: 0, signal: null, timedOut: false, stdout: "danaco-code 1.0.0\n", stderr: "", durationMs: 1 };
      return host.spawn(request);
    },
  };
  const code = await runBackgroundAgent(directory, runnerEnv({ DANACO_REMOTE_PROVISION_ENABLE: "true", DANACO_REMOTE_PROVISION_SOURCE_PATH: source }), systemClock, { host: scripted });
  expect(code).toBe(0);
  expect(installed).toBe(true);
  expect(commands.some((command) => command.includes("base64 -d"))).toBe(true);
  expect(sessionStore(SESSION).load(1, Date.now()).state).toBe("ready");
});

test("a remote agent fails explicitly when Code CLI is absent and provisioning is disabled", async () => {
  const directory = seedRemoteAgent();
  const { host, commands } = fakeHost({ engineInstalled: false });
  const code = await runBackgroundAgent(directory, runnerEnv(), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(1);
  expect(stored.state).toBe("error");
  expect(stored.error).toContain("ProvisionError");
  expect(commands.some((command) => command.includes(AGENT_RUN_MARKER))).toBe(false);
});

test("a remote agent reports a failed ssh connection as an error state", async () => {
  const directory = seedRemoteAgent();
  const { host } = fakeHost({ engineInstalled: true, connectionFails: true });
  const code = await runBackgroundAgent(directory, runnerEnv(), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(1);
  expect(stored.state).toBe("error");
});

test("a remote agent fails explicitly when the configured target is not ssh", async () => {
  const directory = seedRemoteAgent();
  const { host } = fakeHost({ engineInstalled: true });
  const code = await runBackgroundAgent(directory, runnerEnv({ DANACO_REMOTE_TARGET: "local" }), systemClock, { host });
  const stored = sessionStore(SESSION).load(1, Date.now());
  expect(code).toBe(1);
  expect(stored.state).toBe("error");
  expect(stored.error).toContain("TargetUnavailableError");
});

test("the stop marker aborts a remote run and the agent ends in the stopped state", async () => {
  const directory = seedRemoteAgent();
  const store = sessionStore(SESSION);
  const { host, commands } = fakeHost({ engineInstalled: true, hang: true });
  const running = runBackgroundAgent(directory, runnerEnv(), systemClock, { host });
  const deadline = Date.now() + 8000;
  while (!commands.some((command) => command.includes(AGENT_RUN_MARKER)) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  store.writeMarker(1, FILES.stopMarker, new Date().toISOString());
  const code = await running;
  expect(code).toBe(0);
  expect(store.load(1, Date.now()).state).toBe("stopped");
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
