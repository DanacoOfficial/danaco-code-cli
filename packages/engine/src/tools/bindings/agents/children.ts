// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/agents/children.ts
// Responsibility:   Moduł children.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/agents/children — dzieci narzędzia Agent.
 *
 * Odpowiedzialność: moduł odczytuje dzieci narzędzia `Agent` i członków zespołu z magazynu Code CLI
 * na potrzeby pulpitu Status i rozliczenia kosztów narzędzia SessionCost.
 *
 * Zależności: moduł korzysta z konfiguracji Code CLI, z magazynu agentów oraz z typu kosztu agenta
 * modułu `usage`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { readAgentsSettings } from "../../agents/config.ts";
import { AgentStore, WORKING_STATES, secondsOf, systemAccount } from "../../agents/store.ts";
import type { AgentRecord } from "../../agents/store.ts";
import type { AgentCost } from "./usage.ts";

/**
 * Pozycja dziecka narzędzia Agent: numer, stan, rodzaj, model i zadanie.
 */
interface ChildEntry {
  number: string;
  state: string;
  type: string;
  model: string;
  task: string;
}

/**
 * Przedrostek etykiety dziecka narzędzia Agent w zestawieniach kosztów i wykazach.
 */
const LABEL = "sub-";
const MS_PER_SECOND = 1000;

function stateOf(record: AgentRecord): string {
  if (WORKING_STATES.includes(record.state)) return "running";
  return record.state === "error" || record.state === "stopped" ? record.state : "done";
}

function records(env: EnvSource, sessionId: string, nowMs: number): AgentRecord[] {
  return new AgentStore(readAgentsSettings(env), sessionId, systemAccount(env)).all(nowMs);
}

/** Dzieci `Agent` i członkowie zespołu sesji; numer z przedrostkiem odróżnia je od agentów `AgentStart`. */
function childEntries(env: EnvSource, sessionId: string, nowMs: number): ChildEntry[] {
  return records(env, sessionId, nowMs).map((record) => ({
    number: LABEL + String(record.number),
    state: stateOf(record),
    type: record.roleName === "" ? record.type : record.roleName,
    model: record.model,
    task: record.description,
  }));
}

/**
 * Wylicza koszty dzieci narzędzia Agent bieżącej sesji.
 *
 * @param env Źródło zmiennych środowiskowych z konfiguracją agentów.
 * @param sessionId Identyfikator sesji, której dzieci są odczytywane.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Lista kosztów z etykietą, modelem, kwotą w dolarach i czasem zdarzenia.
 */
function childCosts(env: EnvSource, sessionId: string, nowMs: number): AgentCost[] {
  return records(env, sessionId, nowMs).map((record) => ({
    label: LABEL + String(record.number),
    model: record.model,
    costUsd: record.totalCostUsd,
    at: (secondsOf(record.endedAt) ?? secondsOf(record.startedAt) ?? nowMs / MS_PER_SECOND) * MS_PER_SECOND,
  }));
}

/**
 * Wyznacza znacznik wersji zestawu dzieci, zmieniający się wraz z numerem lub stanem dowolnego dziecka.
 *
 * @param entries Pozycje dzieci narzędzia Agent.
 * @returns Napis złożony z par numer i stan, rozdzielonych przecinkami.
 */
function childRevision(entries: readonly ChildEntry[]): string {
  return entries.map((entry) => entry.number + ":" + entry.state).join(",");
}

export { LABEL, childCosts, childEntries, childRevision };
export type { ChildEntry };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
