// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Interfejs `usage` narzędzia SessionCost: dziennik sesji i księga kosztów Code CLI, koszt agentów w tle.

import { join } from "node:path";
import type { EnvSource } from "../../../config/index.ts";
import { costLedgerStore } from "../../../core/cost-ledger.ts";
import type { CostEntry } from "../../../core/cost-ledger.ts";
import { openJournal } from "../../../core/journal.ts";
import { resolveCoreConfig } from "../../../core/keys.ts";
import type { JournalBackend } from "../../../core/keys.ts";
import { readEngineKeys } from "../../../engine/keys.ts";

/** `cost_usd` równe `null` oznacza wycenę z cennika Operatora. */
interface UsageRow {
  at: number;
  model: string;
  agent: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number | null;
}

interface AgentCost {
  label: string;
  model: string;
  costUsd: number;
  at: number;
}

const MAIN_AGENT = "main";
const UNKNOWN_MODEL = "nieznany";

function ledgerRow(entry: CostEntry): UsageRow {
  return {
    at: entry.at,
    model: entry.model,
    agent: MAIN_AGENT,
    input_tokens: entry.usage.input_tokens,
    output_tokens: entry.usage.output_tokens,
    cache_read_tokens: entry.usage.cache_read_input_tokens ?? 0,
    cache_write_tokens: entry.usage.cache_creation_input_tokens ?? 0,
    cost_usd: entry.cost.priced ? entry.cost.totalUsd : null,
  };
}

/** Zdarzenia `usage.settled` dziennika sesji sprowadzone księgą kosztów do wpisów na żądanie. */
async function ledgerRows(env: EnvSource, sessionDir: string): Promise<UsageRow[]> {
  const keys = readEngineKeys(env);
  const journal = openJournal(keys.journalBackend as JournalBackend, join(sessionDir, keys.journalFile));
  await journal.load();
  let state = costLedgerStore.init(resolveCoreConfig(env));
  for (const event of journal.replay()) state = costLedgerStore.reduce(state, event);
  return Object.values(state.entries)
    .sort((left, right) => left.seq - right.seq)
    .map(ledgerRow);
}

/** Agent w tle zgłasza wyłącznie koszt łączny, bez liczby tokenów. */
function agentRow(agent: AgentCost): UsageRow {
  return { at: agent.at, model: agent.model === "" ? UNKNOWN_MODEL : agent.model, agent: agent.label, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: agent.costUsd };
}

async function usageRecords(env: EnvSource, sessionDir: string, agents: readonly AgentCost[]): Promise<UsageRow[]> {
  const main = await ledgerRows(env, sessionDir);
  return [...main, ...agents.filter((agent) => agent.costUsd > 0).map(agentRow)];
}

export { usageRecords };
export type { AgentCost, UsageRow };
