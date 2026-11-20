// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Księgowanie wyniku agenta: podział zużycia na wejście, wyjście, pamięć podręczną i myślenie oraz
// statystyka wywołań narzędzi, sumowane w AgentAccounting zwracanym przez narzędzie Agent.

import { emptySpent } from "../../agents/budget.ts";
import type { Spent } from "../../agents/types.ts";
import type { AgentAccounting, ToolStat, UsageBreakdown } from "../../agents/shared-types.ts";

function emptyUsage(): UsageBreakdown {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 };
}

function addUsage(base: UsageBreakdown, delta: Partial<UsageBreakdown>): UsageBreakdown {
  return {
    inputTokens: base.inputTokens + (delta.inputTokens ?? 0),
    outputTokens: base.outputTokens + (delta.outputTokens ?? 0),
    cacheReadTokens: base.cacheReadTokens + (delta.cacheReadTokens ?? 0),
    cacheCreationTokens: base.cacheCreationTokens + (delta.cacheCreationTokens ?? 0),
    thinkingTokens: base.thinkingTokens + (delta.thinkingTokens ?? 0),
  };
}

function billableTokens(usage: UsageBreakdown): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
}

/** Dopisuje jedno wywołanie narzędzia, scalając wpisy o tej samej nazwie. */
function recordToolCall(stats: readonly ToolStat[], tool: string, ok: boolean, durationMs: number): ToolStat[] {
  return addStat(stats, { tool, calls: 1, failures: ok ? 0 : 1, durationMs: Math.max(0, durationMs) });
}

function addStat(stats: readonly ToolStat[], delta: ToolStat): ToolStat[] {
  const out = stats.map((stat) => ({ ...stat }));
  const found = out.find((stat) => stat.tool === delta.tool);
  const target = found ?? { tool: delta.tool, calls: 0, failures: 0, durationMs: 0 };
  target.calls += delta.calls;
  target.failures += delta.failures;
  target.durationMs += delta.durationMs;
  if (found === undefined) out.push(target);
  return out;
}

function mergeToolStats(left: readonly ToolStat[], right: readonly ToolStat[]): ToolStat[] {
  let out = left.map((stat) => ({ ...stat }));
  for (const stat of right) out = addStat(out, stat);
  return out;
}

function buildAccounting(spent: Spent, usage: UsageBreakdown, toolStats: readonly ToolStat[]): AgentAccounting {
  return { spent, usage, toolStats: toolStats.map((stat) => ({ ...stat })) };
}

/** Rozliczenie puste dla agenta, który jeszcze nic nie zużył. */
function emptyAccounting(): AgentAccounting {
  return buildAccounting(emptySpent(), emptyUsage(), []);
}

export { addUsage, billableTokens, buildAccounting, emptyAccounting, emptyUsage, mergeToolStats, recordToolCall };
