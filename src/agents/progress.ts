// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Podsumowania postępu agenta i historia tur: tracker zapisuje krótkie podsumowania po turach,
// przycina historię do limitu i udostępnia migawkę dla widoku oraz wyniku AgentResult.

import { readAgentDefinitionsConfig } from "./definitions.ts";
import type { EnvSource } from "../config/index.ts";
import type { AgentProgress } from "./shared-types.ts";

const DEFAULT_SUMMARY_LIMIT = 200;

interface ProgressConfig {
  enabled: boolean;
  historyMax: number;
}

function readProgressConfig(env?: EnvSource): ProgressConfig {
  return readAgentDefinitionsConfig(env).progress;
}

function summarize(text: string, limit: number = DEFAULT_SUMMARY_LIMIT): string {
  if (limit < 1) return "";
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length <= limit ? collapsed : collapsed.slice(0, limit - 1) + "…";
}

class ProgressTracker {
  private readonly byAgent = new Map<number, AgentProgress[]>();
  private readonly config: ProgressConfig;
  private readonly now: () => number;
  constructor(config: ProgressConfig, now: () => number = Date.now) {
    this.config = config;
    this.now = now;
  }

  record(agentNumber: number, summaryText: string): AgentProgress | undefined {
    if (!this.config.enabled) return undefined;
    const entry: AgentProgress = { number: agentNumber, summary: summarize(summaryText), updatedAt: this.now() };
    const list = this.byAgent.get(agentNumber) ?? [];
    list.push(entry);
    while (this.config.historyMax > 0 && list.length > this.config.historyMax) list.shift();
    this.byAgent.set(agentNumber, list);
    return entry;
  }

  latest(agentNumber: number): AgentProgress | undefined {
    const list = this.byAgent.get(agentNumber);
    return list !== undefined && list.length > 0 ? list[list.length - 1] : undefined;
  }

  history(agentNumber: number): AgentProgress[] {
    return [...(this.byAgent.get(agentNumber) ?? [])];
  }

  snapshot(): AgentProgress[] {
    const rows: AgentProgress[] = [];
    for (const list of this.byAgent.values()) {
      const last = list[list.length - 1];
      if (last !== undefined) rows.push(last);
    }
    return rows.sort((a, b) => a.number - b.number);
  }
}

export { DEFAULT_SUMMARY_LIMIT, readProgressConfig, summarize, ProgressTracker };
export type { ProgressConfig };
