// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolContext } from "../core/index.ts";
import { agentView, runtimeOf } from "./common.ts";
import type { AgentView } from "./common.ts";
import { launchAgent } from "./start.ts";
import type { StartInput } from "./start.ts";
import { stopCurrentTurn } from "./turn.ts";

interface AgentsCost {
  spentUsd: number;
  budgetUsd: number;
  remainingUsd: number | null;
}

interface StartedAgent {
  number: number;
  note: string;
  finished: Promise<AgentView>;
}

/** Miejsce pracy agenta; gałąź jest pusta bez własnego worktree. */
interface AgentWorkspace {
  directory: string;
  baseDirectory: string;
  branch: string;
  task: string;
}

/** Usługa `agents` dla innych programów; metody działają w zadaniu wywołania, którego kontekst otrzymują. */
interface AgentsService {
  list(context: ToolContext): AgentView[];
  get(context: ToolContext, number: number): AgentView | null;
  cost(context: ToolContext): AgentsCost;
  /** Uruchamia agenta w zadaniu wywołującego narzędzia; `stop` kończy wtedy samą turę agenta, a nie całe zadanie. */
  start(context: ToolContext, input: StartInput): Promise<StartedAgent>;
  stop(context: ToolContext, number: number, reason: string): boolean;
  result(context: ToolContext, number: number): string;
  workspace(context: ToolContext, number: number): AgentWorkspace | null;
  /** Zgłasza każdą zmianę stanu agenta sesji tego kontekstu; odbiorcy innych sesji procesu jej nie widzą. */
  subscribe(context: ToolContext, listener: (view: AgentView) => void): () => void;
}

const agentsService: AgentsService = {
  list: (context) => runtimeOf(context).store.all().map(agentView),
  get: (context, number) => {
    const record = runtimeOf(context).store.find(number);
    return record === null ? null : agentView(record);
  },
  cost: (context) => {
    const runtime = runtimeOf(context);
    const spentUsd = runtime.store.all().reduce((sum, record) => sum + record.costUsd, 0);
    const budgetUsd = runtime.settings.budgetTotalUsd;
    return { spentUsd, budgetUsd, remainingUsd: budgetUsd > 0 ? Math.max(budgetUsd - spentUsd, 0) : null };
  },
  start: async (context, input) => {
    const launched = await launchAgent(context, input, true);
    return { number: launched.record.number, note: launched.note, finished: launched.turn.then(agentView) };
  },
  stop: (context, number, reason) => {
    const runtime = runtimeOf(context);
    const record = runtime.store.find(number);
    return record === null ? false : stopCurrentTurn(runtime, record, reason);
  },
  result: (context, number) => {
    const runtime = runtimeOf(context);
    return runtime.store.find(number) === null ? "" : runtime.store.readResult(number);
  },
  workspace: (context, number) => {
    const record = runtimeOf(context).store.find(number);
    return record === null ? null : { directory: record.directory, baseDirectory: record.baseDirectory, branch: record.branch, task: record.task };
  },
  subscribe: (context, listener) => runtimeOf(context).store.subscribe((record) => listener(agentView(record))),
};

export { agentsService };
export type { AgentWorkspace, AgentsCost, AgentsService, StartedAgent };
