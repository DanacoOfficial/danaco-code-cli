// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Ekran operatora w kliencie okienkowym pokazuje agentów sesji i przebieg każdego z nich. Rejestr
// agentów przechowuje tylko bieżący stan, dlatego przebieg powstaje tu z kolejnych zmian stanu.

import type { AgentRegistry } from "../agents/registry.ts";
import type { AgentState, AgentStatus } from "../agents/types.ts";
import type { ControlResult } from "./control.ts";

interface AgentRow {
  id: string;
  label: string;
  role: "main" | "background";
  status: "running" | "idle" | "done" | "error";
  model: string;
  cost_usd: number;
  turns: number;
  started_at: string;
  updated_at: string;
  parent_id: string;
  summary: string;
}

interface AgentRunEvent {
  ts: string;
  kind: string;
  text: string;
}

interface AgentsPort {
  list(): AgentRow[];
  runs(id: string): AgentRunEvent[] | undefined;
}

// Klient zna cztery stany; stany pośrednie rejestru zwija się do najbliższego z nich.
function statusOf(state: AgentState): AgentRow["status"] {
  if (state === "running" || state === "stopping") return "running";
  if (state === "done" || state === "stopped") return "done";
  return state === "failed" ? "error" : "idle";
}

function iso(time: number | undefined): string {
  return time === undefined ? "" : new Date(time).toISOString();
}

function agentRow(status: AgentStatus, updatedAt: number): AgentRow {
  const spec = status.spec;
  return {
    id: status.id,
    label: spec.role,
    role: spec.parentId ? "background" : "main",
    status: statusOf(status.state),
    model: spec.modelCode,
    cost_usd: status.spent.costUsd,
    turns: status.spent.toolCalls,
    started_at: iso(status.startedAt ?? status.createdAt),
    updated_at: iso(updatedAt),
    parent_id: spec.parentId ?? "",
    summary: status.error ?? spec.whenToUse ?? "",
  };
}

/**
 * Przebieg każdego agenta jest ograniczony do `limit` ostatnich zdarzeń, żeby długotrwała sesja
 * nie zajmowała coraz więcej pamięci. Zdarzenie powstaje tylko przy zmianie stanu albo błędu.
 */
function watchAgents(registry: AgentRegistry, now: () => number, limit: number): AgentsPort {
  const runs = new Map<string, AgentRunEvent[]>();
  const updated = new Map<string, number>();
  const last = new Map<string, string>();
  const record = (id: string, kind: string, text: string): void => {
    const list = runs.get(id) ?? [];
    list.push({ ts: iso(now()), kind, text });
    if (list.length > limit) list.splice(0, list.length - limit);
    runs.set(id, list);
  };
  registry.changed.subscribe((event) => {
    updated.set(event.id, now());
    if (event.type === "removed") return record(event.id, "removed", "");
    const status = event.status;
    if (!status) return;
    const key = `${status.state}|${status.error ?? ""}`;
    if (last.get(event.id) === key) return;
    last.set(event.id, key);
    record(event.id, status.state, status.error ?? "");
  });
  return {
    list: () =>
      registry.list().map((status) => agentRow(status, updated.get(status.id) ?? status.createdAt)),
    runs: (id) => (registry.get(id) || runs.has(id) ? (runs.get(id) ?? []) : undefined),
  };
}

function handleAgentsRequest(
  body: Record<string, unknown>,
  port: AgentsPort | undefined,
): ControlResult {
  const subtype = String(body.subtype);
  if (!port) {
    const error = `Unsupported control request subtype: ${subtype}`;
    return { ok: false, error, code: "unsupported_request" };
  }
  if (subtype === "agents_list") return { ok: true, response: { agents: port.list() } };
  const id = body.agent_id;
  if (typeof id !== "string" || id === "") {
    return { ok: false, error: "agent_runs: agent_id must be a non-empty string" };
  }
  const events = port.runs(id);
  if (!events) return { ok: false, error: `agent_runs: unknown agent: ${id}` };
  return { ok: true, response: { events } };
}

const AGENT_SUBTYPES: readonly string[] = ["agents_list", "agent_runs"];

export { AGENT_SUBTYPES, agentRow, watchAgents, handleAgentsRequest };
export type { AgentRow, AgentRunEvent, AgentsPort };
