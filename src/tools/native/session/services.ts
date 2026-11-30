// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: interfejsy programów współpracujących programu sesji (sektor narzędzi
//   natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje kontrakty odczytu danych z programów współpracujących
//   (zadania, agenci, dowody weryfikacji, rewizje repozytorium, budżet kosztu) oraz procedury
//   bezpiecznego odczytu tych interfejsów, dla których brak podłączenia programu albo błąd
//   odczytu dają wartość zastępczą zamiast wyjątku. Moduł udostępnia też klasyfikację stanów
//   zadań oraz zliczanie zadań według tych stanów. Operacje ograniczają się do odczytu.
// Zależności: klasa ToolError oraz typ ToolContext z rdzenia sektora narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/** Interfejs odczytu zadań z programu `tasks`; `revision` zwraca znacznik wersji stanu zadań. */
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

/** Interfejs odczytu agentów z programu `agents`; `revision` zwraca znacznik wersji stanu agentów. */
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

/** Interfejs odczytu dowodów weryfikacji z programu `verify`. */
interface VerifyReader {
  list(): readonly EvidenceEntry[] | Promise<readonly EvidenceEntry[]>;
}

/** Rewizja repozytorium w zakresie potrzebnym raportowi: skrót, temat i liczba plików. */
interface RevisionEntry {
  hash: string;
  subject: string;
  files?: number;
}

/** Interfejs `git`: rewizje utworzone od podanego czasu (milisekundy UTC). */
interface GitReader {
  revisions(sinceMs: number): readonly RevisionEntry[] | Promise<readonly RevisionEntry[]>;
}

/** Stan budżetu kosztu sesji: wartość wydana, limit (albo jego brak) i jednostka rozliczenia. */
interface BudgetEntry {
  spent: number;
  limit: number | null;
  unit: string;
}

/** Interfejs `cost` narzędzia `SessionCost`: koszt sesji i limit budżetu. */
interface CostReader {
  budget(): BudgetEntry | Promise<BudgetEntry>;
}

/**
 * Wynik odczytu interfejsu programu współpracującego: flaga podłączenia programu, odczytana
 * wartość (albo wartość zastępcza) oraz komunikat błędu, pusty przy odczycie bez błędu.
 */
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

/** Liczniki zadań według stanu: otwarte, w toku, zablokowane, gotowe, ukończone i po terminie. */
interface TaskCounters {
  open: number;
  in_progress: number;
  blocked: number;
  ready: number;
  done: number;
  overdue: number;
}

const CLOSED_STATUSES = new Set(["completed", "done", "cancelled", "deleted"]);

/** Czy zadanie jest ukończone, to jest ma stan `completed` albo `done`. */
function isDone(task: TaskEntry): boolean {
  return task.status === "completed" || task.status === "done";
}

/** Identyfikatory zadań blokujących, które nie są jeszcze zamknięte, dla podanego zadania. */
function unresolved(task: TaskEntry, byId: ReadonlyMap<string, TaskEntry>): string[] {
  return (task.blockedBy ?? []).filter((id) => {
    const blocker = byId.get(id);
    return blocker !== undefined && !CLOSED_STATUSES.has(blocker.status);
  });
}

/** Czy zadanie jest zablokowane: ma stan `blocked` albo oczekuje na niezamknięte zadanie blokujące. */
function isBlocked(task: TaskEntry, byId: ReadonlyMap<string, TaskEntry>): boolean {
  return !CLOSED_STATUSES.has(task.status) && (task.status === "blocked" || unresolved(task, byId).length > 0);
}

/** Czy zadanie jest gotowe do podjęcia: ma stan `pending` i nie jest zablokowane. */
function isReady(task: TaskEntry, byId: ReadonlyMap<string, TaskEntry>): boolean {
  return task.status === "pending" && !isBlocked(task, byId);
}

/** Buduje mapę zadań według identyfikatora, ułatwiającą wyszukanie zadań blokujących. */
function indexTasks(tasks: readonly TaskEntry[]): Map<string, TaskEntry> {
  return new Map(tasks.map((task) => [task.id, task]));
}

/**
 * Zlicza zadania według stanu, zwracając komplet liczników.
 *
 * @param tasks Lista zadań do policzenia.
 * @returns Liczniki zadań otwartych, w toku, zablokowanych, gotowych, ukończonych i po terminie.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
