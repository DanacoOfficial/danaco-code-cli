// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/agents/usage.ts
// Responsibility:   Moduł usage.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/agents/usage — rejestr zużycia dla narzędzia SessionCost.
 *
 * Odpowiedzialność: moduł buduje interfejs `usage` narzędzia SessionCost na podstawie dziennika
 * sesji i księgi kosztów Code CLI oraz kosztów agentów działających w tle.
 *
 * Zależności: moduł korzysta z konfiguracji Code CLI, z księgi kosztów i dziennika rdzenia oraz z
 * modułu `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { join } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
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

/**
 * Koszt agenta: etykieta, model, kwota w dolarach oraz czas zdarzenia.
 */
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

/**
 * Buduje rekordy zużycia z księgi kosztów sesji oraz z kosztów agentów; agenci bez kosztu są pomijani.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param sessionDir Katalog sesji z dziennikiem i księgą kosztów.
 * @param agents Koszty agentów dołączane do rekordów.
 * @returns Lista rekordów zużycia.
 */
async function usageRecords(env: EnvSource, sessionDir: string, agents: readonly AgentCost[]): Promise<UsageRow[]> {
  const main = await ledgerRows(env, sessionDir);
  return [...main, ...agents.filter((agent) => agent.costUsd > 0).map(agentRow)];
}

export { usageRecords };
export type { AgentCost, UsageRow };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
