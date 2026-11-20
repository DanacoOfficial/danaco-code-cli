// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";

/** Zadanie z programu `tasks` w zakresie potrzebnym pulpitowi i raportowi. */
interface TaskEntry {
  id: string;
  subject: string;
  status: string;
  blockedBy?: readonly string[];
  assignee?: string;
  summary?: string;
  overdue?: boolean;
}

interface TasksReader {
  list(): readonly TaskEntry[] | Promise<readonly TaskEntry[]>;
  revision?(): string;
}

/** Agent z programu `agents`; `needsDecision` oznacza oczekiwanie na decyzję. */
interface AgentEntry {
  number: number | string;
  state: string;
  type?: string;
  model?: string;
  task?: string;
  needsDecision?: boolean;
}

interface AgentsReader {
  list(): readonly AgentEntry[] | Promise<readonly AgentEntry[]>;
  revision?(): string;
}

/** Dowód z programu `verify`: wpis `EvidenceRecord` albo wynik `TestRun`, `TestGate`. */
interface EvidenceEntry {
  id: string;
  kind: string;
  verdict: string;
  text: string;
  ref?: string;
}

interface VerifyReader {
  list(): readonly EvidenceEntry[] | Promise<readonly EvidenceEntry[]>;
}

interface RevisionEntry {
  hash: string;
  subject: string;
  files?: number;
}

/** Interfejs `git`: rewizje utworzone od podanego czasu (milisekundy UTC). */
interface GitReader {
  revisions(sinceMs: number): readonly RevisionEntry[] | Promise<readonly RevisionEntry[]>;
}

interface BudgetEntry {
  spent: number;
  limit: number | null;
  unit: string;
}

/** Interfejs `cost` narzędzia `SessionCost`: koszt sesji i limit budżetu. */
interface CostReader {
  budget(): BudgetEntry | Promise<BudgetEntry>;
}

interface Reading<T> {
  connected: boolean;
  value: T;
  error: string;
}

/** Zwraca interfejs innego programu albo `undefined`, gdy integrator go nie podłączył. */
function optionalService<T>(context: ToolContext, name: string): T | undefined {
  try {
    return context.service<T>(name);
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "service_missing") return undefined;
    throw failure;
  }
}

/** Czyta dane interfejsu; brak podłączenia i błąd odczytu dają wartość zastępczą zamiast wyjątku. */
async function readService<S, T>(context: ToolContext, name: string, fallback: T, read: (service: S) => T | Promise<T>): Promise<Reading<T>> {
  const service = optionalService<S>(context, name);
  if (service === undefined) return { connected: false, value: fallback, error: "" };
  try {
    return { connected: true, value: await read(service), error: "" };
  } catch (failure) {
    return { connected: true, value: fallback, error: failure instanceof Error ? failure.message : String(failure) };
  }
}

interface TaskCounters {
  open: number;
  in_progress: number;
  blocked: number;
  ready: number;
  done: number;
  overdue: number;
}

const CLOSED_STATUSES = new Set(["completed", "done", "cancelled", "deleted"]);

function isDone(task: TaskEntry): boolean {
  return task.status === "completed" || task.status === "done";
}

function unresolved(task: TaskEntry, byId: ReadonlyMap<string, TaskEntry>): string[] {
  return (task.blockedBy ?? []).filter((id) => {
    const blocker = byId.get(id);
    return blocker !== undefined && !CLOSED_STATUSES.has(blocker.status);
  });
}

function isBlocked(task: TaskEntry, byId: ReadonlyMap<string, TaskEntry>): boolean {
  return !CLOSED_STATUSES.has(task.status) && (task.status === "blocked" || unresolved(task, byId).length > 0);
}

function isReady(task: TaskEntry, byId: ReadonlyMap<string, TaskEntry>): boolean {
  return task.status === "pending" && !isBlocked(task, byId);
}

function indexTasks(tasks: readonly TaskEntry[]): Map<string, TaskEntry> {
  return new Map(tasks.map((task) => [task.id, task]));
}

function countTasks(tasks: readonly TaskEntry[]): TaskCounters {
  const byId = indexTasks(tasks);
  const counters: TaskCounters = { open: 0, in_progress: 0, blocked: 0, ready: 0, done: 0, overdue: 0 };
  for (const task of tasks) {
    if (isDone(task)) counters.done += 1;
    if (CLOSED_STATUSES.has(task.status)) continue;
    counters.open += 1;
    if (task.overdue === true) counters.overdue += 1;
    if (isBlocked(task, byId)) counters.blocked += 1;
    else if (task.status === "in_progress") counters.in_progress += 1;
    else if (isReady(task, byId)) counters.ready += 1;
  }
  return counters;
}

export { optionalService, readService, countTasks, indexTasks, unresolved, isBlocked, isReady, isDone };
export type { TaskEntry, TasksReader, AgentEntry, AgentsReader, EvidenceEntry, VerifyReader, RevisionEntry, GitReader, BudgetEntry, CostReader, Reading, TaskCounters };
