// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Launcher wiążący port AgentLauncher z maszynerią agentów w tle: tryb background startuje proces i
// zwraca numer, a tryb sync śledzi agenta do stanu końcowego i zwraca wynik według AgentCompletion.

import { toError } from "../../shared/index.ts";
import type { ToolContext } from "../tool.ts";
import { runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { launch, normalizeScope } from "./start.ts";
import type { StartParameters } from "./start.ts";
import { runResult } from "./result.ts";
import { stopRecord } from "./stop.ts";
import { FINAL_STATES, WORKING_STATES } from "./store.ts";
import type { AgentRecord, AgentState } from "./store.ts";
import type { AgentSpec } from "../../agents/types.ts";
import type {
  AgentAccounting,
  AgentChildKind,
  AgentCompletion,
  AgentFinalStatus,
  AgentLauncher,
  AgentToolInput,
} from "../../agents/shared-types.ts";

const WORKTREE_ROLES: readonly string[] = ["executor", "debugger"];
const KNOWN_ROLES: readonly string[] = ["researcher", "executor", "controller", "debugger"];

function resolveType(subagentType: string | undefined, types: readonly string[], fallback: string): string {
  return subagentType !== undefined && types.includes(subagentType) ? subagentType : fallback;
}

function resolveRole(subagentType: string | undefined): string {
  return subagentType !== undefined && KNOWN_ROLES.includes(subagentType) ? subagentType : "";
}

function cleanModel(modelCode: string): string {
  return modelCode === "inherit" ? "" : modelCode;
}

/** Odwzorowuje specyfikację i wejście narzędzia Agent na parametry uruchomienia agenta w tle. */
function toStartParameters(spec: AgentSpec, input: AgentToolInput, runtime: AgentsRuntime, cwd: string): StartParameters {
  const directory = input.cwd !== undefined && input.cwd.length > 0 ? input.cwd : cwd;
  const role = resolveRole(input.subagentType);
  return {
    task: spec.prompt,
    description: input.description ?? "",
    type: resolveType(input.subagentType, runtime.settings.TYPES, runtime.settings.DEFAULT_TYPE),
    notify: runtime.settings.NOTIFY_DEFAULT,
    role,
    model: cleanModel(spec.modelCode),
    effort: spec.effort ?? "",
    directory,
    maxTurns: input.maxTurns ?? 0,
    budgetUsd: spec.budget?.costUsd ?? 0,
    writeScope: normalizeScope(input.writeScope, directory, runtime.settings, runtime.env),
    worktree: input.isolation === "worktree" || WORKTREE_ROLES.includes(role),
    ...(spec.cacheTtl !== undefined && { cacheTtl: spec.cacheTtl }),
  };
}

function finalStatus(state: AgentState): AgentFinalStatus {
  if (state === "error") return "failed";
  if (state === "stopped") return "stopped";
  return "completed";
}

function recordAccounting(record: AgentRecord): AgentAccounting {
  return {
    spent: { tokens: 0, costUsd: record.totalCostUsd, toolCalls: 0, wallclockSeconds: 0 },
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
    toolStats: [],
  };
}

function toCompletion(record: AgentRecord, text: string, childKind: AgentChildKind): AgentCompletion {
  const completion: AgentCompletion = {
    status: finalStatus(record.state),
    childKind,
    text,
    accounting: recordAccounting(record),
    canContinueAgent: FINAL_STATES.includes(record.state),
  };
  if (record.worktree && record.workingDirectory.length > 0) completion.worktreePath = record.workingDirectory;
  if (record.state === "error" && record.error.length > 0) completion.error = record.error;
  return completion;
}

async function followToEnd(runtime: AgentsRuntime, start: AgentRecord, childKind: AgentChildKind, inner: ToolContext, signal: AbortSignal): Promise<AgentCompletion> {
  const step = runtime.settings.FOLLOW_STEP_S;
  let current = start;
  let text = "";
  while (WORKING_STATES.includes(current.state)) {
    if (signal.aborted) return toCompletion(await stopRecord(runtime, current.number, inner), text || "Synchronous agent was stopped.", childKind);
    try {
      const outcome = await runResult(runtime, { number: current.number, wait_s: step }, inner, step);
      current = outcome.record;
      text = outcome.text;
    } catch (failure) {
      if (signal.aborted) return toCompletion(await stopRecord(runtime, current.number, inner), text || "Synchronous agent was stopped.", childKind);
      throw toError(failure);
    }
  }
  return toCompletion(current, text, childKind);
}

/** Launcher wiążący port z maszynerią agentów w tle w kontekście jednego wywołania narzędzia. */
function createAgentLauncher(context: ToolContext): AgentLauncher {
  const childKindOf = (spec: AgentSpec): AgentChildKind => (spec.launchMode === "fork" ? "fork" : "agent");
  return {
    async launchBackground(spec, input) {
      const runtime = runtimeOf(context);
      const record = launch(runtime, toStartParameters(spec, input, runtime, context.cwd), context.clock.now());
      return { agentId: record.id, number: record.number };
    },
    async runSynchronous(spec, input, signal) {
      const runtime = runtimeOf(context);
      const record = launch(runtime, toStartParameters(spec, input, runtime, context.cwd), context.clock.now());
      return followToEnd(runtime, record, childKindOf(spec), { ...context, signal }, signal);
    },
  };
}

export { createAgentLauncher, finalStatus, followToEnd, recordAccounting, resolveRole, resolveType, toCompletion, toStartParameters };
