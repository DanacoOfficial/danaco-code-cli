// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł plików zadań dla podsystemu session. Odpowiada za odczyt magazynu zadań programu Tasks
// (`<katalog>/<sesja>.json`), czas, gotowość, kolejność, liczniki i zapis atomowy plików raportu.

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { ToolError } from "../tool.ts";

// --- Zadanie i stałe statusów ---
/** Zadanie z magazynu; pola poza wymienionymi zachowane bez interpretacji. */
interface TaskRecord {
  id: string;
  subject?: string;
  status?: string;
  priority?: string;
  blockedBy?: string[];
  blocks?: string[];
  due?: string;
  done_summary?: string;
  updated_at?: string;
  [key: string]: unknown;
}

/** Statusy zadań w kolejności liczników. */
const STATUSES = ["pending", "in_progress", "completed", "blocked", "cancelled"] as const;
/** Statusy zamykające zadanie: nie blokują zadań zależnych. */
const RESOLVED = new Set(["completed", "cancelled"]);
/** Statusy zadań otwartych. */
const OPEN = new Set(["pending", "in_progress", "blocked"]);
/** Liczniki pulpitu z pliku stanu zadań. */
interface StateCounters {
  total: number;
  open: number;
  pending: number;
  in_progress: number;
  blocked: number;
  ready: number;
  done: number;
  cancelled: number;
  overdue: number;
}

/** Ranga priorytetu do sortowania (pilne najpierw). */
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

// --- Czas ---
/**
 * Czas UTC z `RRRR-MM-DD[THH:MM[:SS]][Z]` jako milisekundy epoki; `undefined` dla pustego albo
 * złego.
 */
function parseTime(text: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?Z?$/.exec(text ?? "");
  if (match === null) return undefined;
  const part = (index: number): number => Number(match[index] ?? 0);
  const value = Date.UTC(part(1), part(2) - 1, part(3), part(4), part(5), part(6));
  return Number.isNaN(value) ? undefined : value;
}

// --- Zapis atomowy ---
/**
 * Zapis przez plik tymczasowy w tym samym katalogu i `rename`; błąd nie zostawia pliku częściowego.
 * Katalog docelowy powstaje w razie potrzeby.
 */
function atomicWrite(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o770 });
  const temporary = path + "." + randomBytes(4).toString("hex") + ".tmp";
  try {
    writeFileSync(temporary, text, { encoding: "utf8", mode: 0o660, flag: "wx" });
    renameSync(temporary, path);
  } catch (failure) {
    try {
      unlinkSync(temporary);
    } catch {}
    throw failure;
  }
}

// --- Odczyt magazynu ---
/** Komunikat błędu systemowego: `code` błędu Node (np. EACCES) albo nazwa klasy. */
function errorReason(failure: unknown): string {
  if (failure instanceof Error) {
    const code = (failure as NodeJS.ErrnoException).code;
    return code ?? failure.name;
  }
  return "Error";
}

/**
 * Zadania z pliku magazynu (numer → zadanie); brak pliku daje pusty obiekt, plik nieczytelny
 * błąd `permission`/`not_found`, a niepoprawny JSON albo struktura błąd `invalid_argument`.
 */
function readTasks(path: string): Record<string, TaskRecord> {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    throw new ToolError(code === "EACCES" || code === "EPERM" ? "permission" : "not_found", "Task state file is unreadable: " + errorReason(failure) + ".", "Repeat the call; the state file has not been changed.");
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ToolError("invalid_argument", "Task state file contains invalid JSON; it will be set aside on the next change.", "The file is set aside on the next task change of this session (TaskCreate or TaskUpdate); reading does not repair it.");
  }
  const tasks = typeof data === "object" && data !== null ? (data as { tasks?: unknown }).tasks : undefined;
  if (typeof tasks !== "object" || tasks === null || Array.isArray(tasks)) throw new ToolError("invalid_argument", "Task state file has an invalid structure.");
  const result: Record<string, TaskRecord> = {};
  for (const [id, task] of Object.entries(tasks as Record<string, unknown>))
    if (typeof task === "object" && task !== null && !Array.isArray(task)) result[id] = { ...(task as Record<string, unknown>), id };
  return result;
}

// --- Widoki, gotowość, kolejność i liczniki ---
/** Widoki zadań dla raportu: pola bez historii i rewizji magazynu, z wyliczonym `blocks`. */
function views(tasks: Record<string, TaskRecord>): TaskRecord[] {
  const blocks: Record<string, string[]> = {};
  for (const id of Object.keys(tasks)) blocks[id] = [];
  for (const [id, task] of Object.entries(tasks)) for (const blocker of task.blockedBy ?? []) blocks[blocker]?.push(id);
  return Object.entries(tasks).map(([id, task]) => {
    const { history: _history, grev: _grev, ...rest } = task;
    return { ...rest, id, blocks: [...(blocks[id] ?? [])].sort((left, right) => Number(left) - Number(right)) };
  });
}

/**
 * Zadanie `pending`, którego wszystkie blokady są zakończone albo anulowane (usunięta blokada nie
 * blokuje).
 */
function isReady(task: TaskRecord, byId: Record<string, TaskRecord>): boolean {
  return task.status === "pending" && (task.blockedBy ?? []).every((blocker) => RESOLVED.has(byId[blocker]?.status ?? "completed"));
}

/** Blokady zadania, które nie są jeszcze zakończone ani anulowane. */
function unresolved(task: TaskRecord, byId: Record<string, TaskRecord>): string[] {
  return (task.blockedBy ?? []).filter((blocker) => !RESOLVED.has(byId[blocker]?.status ?? "completed"));
}

/** Sortowanie wg `priority` (pilne najpierw) albo `id`; remis rozstrzyga numer zadania. */
function sortTasks(items: TaskRecord[], sort: "id" | "priority" = "id"): TaskRecord[] {
  const number = (task: TaskRecord): number => Number(task.id);
  if (sort === "priority")
    return [...items].sort((left, right) => (PRIORITY_RANK[left.priority ?? "normal"] ?? 2) - (PRIORITY_RANK[right.priority ?? "normal"] ?? 2) || number(left) - number(right));
  return [...items].sort((left, right) => number(left) - number(right));
}

/** Liczniki statusów zadań raportu. */
function counts(items: TaskRecord[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const status of STATUSES) result[status] = 0;
  for (const task of items) if (task.status !== undefined) result[task.status] = (result[task.status] ?? 0) + 1;
  return result;
}

/**
 * Liczniki pulpitu z pliku stanu zadań: `total, open, pending, in_progress, blocked, ready, done,
 * cancelled, overdue`; brak albo nieczytelny plik daje zera. `overdue` = otwarte z `due` < teraz.
 */
function readState(path: string, nowMs: number): StateCounters {
  const result: StateCounters = { total: 0, open: 0, pending: 0, in_progress: 0, blocked: 0, ready: 0, done: 0, cancelled: 0, overdue: 0 };
  let tasks: Record<string, TaskRecord>;
  try {
    tasks = readTasks(path);
  } catch {
    return result;
  }
  const list = Object.values(tasks);
  result.total = list.length;
  for (const task of list) {
    const status = task.status ?? "";
    if (OPEN.has(status)) {
      result.open += 1;
      if (status === "pending") result.pending += 1;
      else if (status === "in_progress") result.in_progress += 1;
      else result.blocked += 1;
      const due = parseTime(String(task.due ?? ""));
      if (due !== undefined && due < nowMs) result.overdue += 1;
      if (isReady(task, tasks)) result.ready += 1;
    } else if (status === "completed") result.done += 1;
    else if (status === "cancelled") result.cancelled += 1;
  }
  return result;
}

export { STATUSES, parseTime, atomicWrite, readTasks, views, isReady, unresolved, sortTasks, counts, readState, errorReason };
export type { TaskRecord, StateCounters };
