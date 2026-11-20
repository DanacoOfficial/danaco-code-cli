// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie AgentControl: czasowniki demona (logs, attach, stop, kill, respawn, rm) na agentach w
// tle tej sesji, wsadowo na liście celów, pod bramką uprawnień. Operacje na procesach są
// wstrzykiwalne, aby logika dała się sprawdzić bez uruchamiania procesów.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { cards, viewModel, withId } from "../../view/index.ts";
import type { Card, KeyValueEntry, Severity, ViewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { SideEffects, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { flatSchema, requirePermission, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import type { AgentsSettings } from "./config.ts";
import { FILES, FINAL_STATES, WORKING_STATES, isoNow, processAlive } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import { launchRunner, stopAgent, terminateRunner } from "./runner.ts";
import { DAEMON_VERBS, DEFAULT_VERB_LIMITS, executeVerbRequest, normalizeVerbRequest } from "../../agents/daemon-verbs.ts";
import type { VerbBackend, VerbSignal, VerbTarget } from "../../agents/daemon-verbs.ts";
import type { DaemonVerb } from "../../agents/shared-types.ts";

const READ_VERBS: readonly DaemonVerb[] = ["logs", "attach"];

interface ControlDeps {
  launch: (directory: string, env: EnvSource) => number;
  killGroup: (pid: number, signal: VerbSignal) => void;
  stop: (runtime: AgentsRuntime, record: AgentRecord, clock: Clock) => Promise<void>;
}

function killGroup(pid: number, signal: VerbSignal): void {
  const nodeSignal = signal === "KILL" ? "SIGKILL" : "SIG" + signal;
  if (!processAlive(pid)) return;
  try {
    process.kill(-pid, nodeSignal as NodeJS.Signals);
  } catch {
    try {
      process.kill(pid, nodeSignal as NodeJS.Signals);
    } catch {
      return;
    }
  }
}

const REAL_DEPS: ControlDeps = {
  launch: launchRunner,
  killGroup,
  stop: (runtime, record, clock) => stopAgent(runtime.store, record, runtime.settings, clock),
};

function tailFile(path: string, lines: number): string[] {
  try {
    const parts = readFileSync(path, "utf8").split("\n");
    if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
    return parts.slice(-lines);
  } catch {
    return [];
  }
}

function targetOf(runtime: AgentsRuntime, token: string, nowMs: number): VerbTarget | undefined {
  const number = Number.parseInt(token, 10);
  if (!Number.isInteger(number) || number <= 0 || String(number) !== token) return undefined;
  const record = runtime.store.peek(number);
  if (record === null) return undefined;
  const running = WORKING_STATES.includes(record.state) && processAlive(record.runnerPid);
  return { token, name: "agent-" + String(number), number, running, final: FINAL_STATES.includes(record.state) || !running };
}

async function respawn(runtime: AgentsRuntime, target: VerbTarget, deps: ControlDeps, clock: Clock): Promise<string> {
  const number = target.number ?? 0;
  const record = runtime.store.load(number, clock.now());
  runtime.store.removeMarker(number, FILES.stopMarker);
  const pid = deps.launch(runtime.store.agentDir(number), runtime.env);
  runtime.store.save({ ...record, runnerPid: pid, state: "working", endedAt: null, resumes: record.resumes + 1 });
  return "respawned as pid " + String(pid);
}

async function killTarget(runtime: AgentsRuntime, target: VerbTarget, signal: VerbSignal, deps: ControlDeps, clock: Clock): Promise<void> {
  const number = target.number ?? 0;
  const record = runtime.store.load(number, clock.now());
  deps.killGroup(record.runnerPid ?? 0, signal);
  runtime.store.save({ ...record, state: "stopped", endedAt: record.endedAt ?? isoNow(clock.now()) });
}

function attachSnapshot(runtime: AgentsRuntime, target: VerbTarget, nowMs: number): string {
  const record = runtime.store.load(target.number ?? 0, nowMs);
  const result = runtime.store.hasResultFile(target.number ?? 0) ? "yes" : "no";
  return "state=" + record.state + " · last step: " + (record.lastStep || "-") + " · result file: " + result;
}

/** Backend czasowników oparty na magazynie i procesie agenta; operacje na procesach są wstrzykiwalne. */
function agentVerbBackend(runtime: AgentsRuntime, clock: Clock, deps: ControlDeps = REAL_DEPS): VerbBackend {
  return {
    resolve: (token) => targetOf(runtime, token, clock.now()),
    logs: async (target, tailLines) => {
      const dir = runtime.store.agentDir(target.number ?? 0);
      const log = tailFile(join(dir, FILES.runnerLog), tailLines);
      return log.length > 0 ? log : tailFile(runtime.store.resultPath(target.number ?? 0), tailLines);
    },
    attach: async (target) => attachSnapshot(runtime, target, clock.now()),
    stop: async (target) => deps.stop(runtime, runtime.store.load(target.number ?? 0, clock.now()), clock),
    kill: (target, signal) => killTarget(runtime, target, signal, deps, clock),
    respawn: (target) => respawn(runtime, target, deps, clock),
    rm: async (target) => runtime.store.remove(target.number ?? 0),
  };
}

function effectsFor(verb: DaemonVerb): SideEffects {
  return READ_VERBS.includes(verb) ? "read" : "write";
}

function severityOf(ok: boolean): Severity {
  return ok ? "success" : "warning";
}

function controlView(verb: DaemonVerb, executions: { target: string; ok: boolean; detail: string; lines?: string[] }[]): ViewModel {
  const items: Card[] = executions.map((execution) => {
    const fields: KeyValueEntry[] = [{ key: "result", value: execution.detail, severity: severityOf(execution.ok) }];
    const body = execution.lines !== undefined && execution.lines.length > 0 ? execution.lines.join("\n") : undefined;
    const card: Card = { title: verb + " " + execution.target, id: "control-" + execution.target, severity: severityOf(execution.ok), fields };
    return body === undefined ? card : { ...card, body };
  });
  return viewModel(withId(cards(items), "agents-control"));
}

async function runControl(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const normalized = normalizeVerbRequest(input);
  if (!normalized.ok) throw new ToolError(normalized.error.code, normalized.error.message, "See the AgentControl schema for allowed verbs, targets and signals.");
  const request = normalized.value;
  const runtime = runtimeOf(context);
  await requirePermission(context, "AgentControl", effectsFor(request.verb), input, runtime.store.sessionDir());
  const backend = agentVerbBackend(runtime, context.clock);
  const batch = await executeVerbRequest(request, backend);
  const text = request.verb + ": " + String(batch.okCount) + " ok, " + String(batch.failCount) + " failed";
  const result: ToolResult = { view: controlView(request.verb, batch.executions), data: { batch }, text };
  if (batch.okCount === 0 && batch.failCount > 0) result.isError = true;
  return result;
}

/** Definicja narzędzia `AgentControl`; limity żądania (cele, liczba wierszy dziennika) pochodzą z `DEFAULT_VERB_LIMITS`. */
function agentControlTool(_settings: AgentsSettings): ToolDefinition {
  return {
    name: "AgentControl",
    title: "Control background agents",
    description: "Runs a daemon verb on background agents of this session, in one batched call over many targets.\n\n# Instructions\n- `verb` is one of: logs, attach, stop, kill, respawn, rm.\n- `targets` lists agent numbers; stop and kill accept many at once.\n- `rm` removes a finished agent entry; stop or kill a running agent first.\n\nDo NOT use it to read one agent result; `AgentResult` serves that.\n\nExample: verb \"stop\", targets [3, 4].",
    inputSchema: flatSchema(
      {
        verb: { type: "string", enum: [...DAEMON_VERBS], description: "Daemon verb: logs, attach, stop, kill, respawn or rm. Default: none (required)." },
        targets: { type: "array", items: { type: ["integer", "string"] }, description: "Agent numbers of this session; many targets run in one batch, at most " + String(DEFAULT_VERB_LIMITS.maxTargets) + ". Default: none (required)." },
        tailLines: { type: "integer", minimum: 1, maximum: DEFAULT_VERB_LIMITS.maxTailLines, description: "For logs: number of trailing log lines. Default: " + String(DEFAULT_VERB_LIMITS.defaultTailLines) + "." },
        signal: { type: "string", enum: ["TERM", "INT", "HUP", "KILL"], description: "Signal for stop and kill. Default: TERM for stop, KILL for kill." },
      },
      ["verb", "targets"],
    ),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: runControl,
  };
}

export { REAL_DEPS, agentControlTool, agentVerbBackend, controlView, killGroup, runControl, tailFile, targetOf };
export type { ControlDeps };
