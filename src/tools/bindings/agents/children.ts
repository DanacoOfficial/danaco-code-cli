// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odczyt dzieci narzędzia `Agent` i członków zespołu z magazynu Code CLI dla pulpitu Status i rozliczenia SessionCost.

import type { EnvSource } from "../../../config/index.ts";
import { readAgentsSettings } from "../../agents/config.ts";
import { AgentStore, WORKING_STATES, secondsOf, systemAccount } from "../../agents/store.ts";
import type { AgentRecord } from "../../agents/store.ts";
import type { AgentCost } from "./usage.ts";

interface ChildEntry {
  number: string;
  state: string;
  type: string;
  model: string;
  task: string;
}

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

function childCosts(env: EnvSource, sessionId: string, nowMs: number): AgentCost[] {
  return records(env, sessionId, nowMs).map((record) => ({
    label: LABEL + String(record.number),
    model: record.model,
    costUsd: record.totalCostUsd,
    at: (secondsOf(record.endedAt) ?? secondsOf(record.startedAt) ?? nowMs / MS_PER_SECOND) * MS_PER_SECOND,
  }));
}

function childRevision(entries: readonly ChildEntry[]): string {
  return entries.map((entry) => entry.number + ":" + entry.state).join(",");
}

export { LABEL, childCosts, childEntries, childRevision };
export type { ChildEntry };
