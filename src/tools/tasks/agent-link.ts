// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Powiązanie zadań z agentem, rolą i zespołem: zapis przypisania w metadanych zadania, wyszukanie
// zadań danego agenta oraz domknięcie zależności po zakończeniu zadania (TaskCompleted).

import { blocksMap, isReady } from "./graph.ts";
import type { TaskMap, TaskRecord } from "./graph.ts";
import type { TaskAgentLink } from "../../agents/shared-types.ts";

const LINK_KEY = "agentLink";

function validateLink(link: TaskAgentLink): void {
  if (link.agentNumber !== undefined && (!Number.isInteger(link.agentNumber) || link.agentNumber < 1))
    throw new Error("agentNumber must be a positive integer");
  if (link.role !== undefined && link.role.length === 0) throw new Error("role must not be empty");
  if (link.teamName !== undefined && link.teamName.length === 0) throw new Error("teamName must not be empty");
  if (link.agentNumber === undefined && link.role === undefined && link.teamName === undefined)
    throw new Error("a link needs at least an agent, a role or a team");
}

/** Zwarta postać linku: pola obecne tylko z wartością. */
function compactLink(taskId: string, link: TaskAgentLink): TaskAgentLink {
  return {
    taskId,
    ...(link.agentNumber !== undefined ? { agentNumber: link.agentNumber } : {}),
    ...(link.role !== undefined ? { role: link.role } : {}),
    ...(link.teamName !== undefined ? { teamName: link.teamName } : {}),
  };
}

/** Nowe metadane zadania z zapisanym przypisaniem; nie zmienia oryginału. */
function linkMetadata(task: TaskRecord, link: TaskAgentLink): Record<string, unknown> {
  validateLink(link);
  const base = (task.metadata ?? {}) as Record<string, unknown>;
  return { ...base, [LINK_KEY]: compactLink(task.id, link) };
}

/** Sugerowana wartość pola przypisania zadania na podstawie linku. */
function assigneeFor(link: TaskAgentLink): string {
  if (link.agentNumber !== undefined) return "agent #" + String(link.agentNumber);
  if (link.role !== undefined) return link.role;
  return link.teamName ?? "";
}

function readLink(task: TaskRecord): TaskAgentLink | undefined {
  const meta = task.metadata as Record<string, unknown> | undefined;
  const raw = meta?.[LINK_KEY];
  if (typeof raw !== "object" || raw === null) return undefined;
  const link = raw as Record<string, unknown>;
  const result: TaskAgentLink = { taskId: typeof link["taskId"] === "string" ? (link["taskId"] as string) : task.id };
  if (typeof link["agentNumber"] === "number") result.agentNumber = link["agentNumber"] as number;
  if (typeof link["role"] === "string") result.role = link["role"] as string;
  if (typeof link["teamName"] === "string") result.teamName = link["teamName"] as string;
  return result;
}

function tasksForAgent(tasks: TaskMap, agentNumber: number): string[] {
  return matching(tasks, (link) => link.agentNumber === agentNumber);
}

function tasksForRole(tasks: TaskMap, role: string): string[] {
  return matching(tasks, (link) => link.role === role);
}

function tasksForTeam(tasks: TaskMap, teamName: string): string[] {
  return matching(tasks, (link) => link.teamName === teamName);
}

function matching(tasks: TaskMap, predicate: (link: TaskAgentLink) => boolean): string[] {
  const ids: string[] = [];
  for (const [id, task] of Object.entries(tasks)) {
    const link = readLink(task);
    if (link !== undefined && predicate(link)) ids.push(id);
  }
  return ids.sort((a, b) => Number(a) - Number(b));
}

function agentForTask(tasks: TaskMap, taskId: string): number | undefined {
  const task = tasks[taskId];
  return task === undefined ? undefined : readLink(task)?.agentNumber;
}

/**
 * Zadania, które czekały na `completedId` i po jego zakończeniu są gotowe. Wywołujący przekazuje
 * mapę ze statusem `completedId` już ustawionym na zakończony.
 */
function completionUnblocks(tasks: TaskMap, completedId: string): string[] {
  const waiting = blocksMap(tasks)[completedId] ?? [];
  return waiting.filter((id) => { const task = tasks[id]; return task !== undefined && isReady(task, tasks); });
}

export {
  LINK_KEY,
  validateLink,
  compactLink,
  linkMetadata,
  assigneeFor,
  readLink,
  tasksForAgent,
  tasksForRole,
  tasksForTeam,
  agentForTask,
  completionUnblocks,
};
