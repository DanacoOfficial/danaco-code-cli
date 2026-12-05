// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/model.ts
// Responsibility:   moduł definiuje typy zadania, stanu magazynu i ustawień, zestawy statusów i priorytetów oraz funkcje pomocnicze normalizacji numerów zadań i odczytu ustawień ze zmiennych środowiskowych programu.
// Dependencies:     moduł korzysta z typu EnvSource warstwy narzędzi natywnych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { variableName } from "@danaco-code-cli/config/vendor-variables.ts";
import type { EnvSource } from "../core/index.ts";

/** To status zadania: oczekujące, w toku, ukończone, zablokowane albo anulowane. */
type Status = "pending" | "in_progress" | "completed" | "blocked" | "cancelled";
/** To priorytet zadania, od niskiego do pilnego. */
type Priority = "low" | "normal" | "high" | "urgent";

/** To kryterium ukończenia sprawdzalne poleceniem z oczekiwanym kodem wyjścia. */
interface CommandCriterion {
  command: string;
  expect_exit: number;
}

/** To kryterium ukończenia sprawdzalne nazwanym dowodem programu `verify`. */
interface EvidenceCriterion {
  evidence: string;
}

/** To kryterium ukończenia zadania: opis tekstowy, polecenie z oczekiwanym wynikiem albo odwołanie do dowodu. */
type DoneWhen = string | CommandCriterion | EvidenceCriterion;

/** To budżet zadania przekazywany agentowi wykonującemu. */
interface Budget {
  tokens?: number;
  minutes?: number;
  cost?: number;
}

/** Wpis historii zadania: rewizja, czas, zmienione pola (para sprzed i po) oraz komentarz. */
interface HistoryEntry {
  rev: number;
  at: number;
  changes: Record<string, [unknown, unknown]>;
  comment?: string;
}

/** To pełny rekord zadania w magazynie sesji wraz z powiązaniami, historią i polami opcjonalnymi. */
interface TaskRecord {
  id: string;
  subject: string;
  description: string;
  status: Status;
  priority: Priority;
  tags: string[];
  blockedBy: string[];
  created: number;
  updated: number;
  /** Rewizja zadania; rośnie o jeden przy każdej zmianie. */
  rev: number;
  /** To rewizja magazynu z chwili ostatniej zmiany zadania. */
  grev: number;
  history: HistoryEntry[];
  activeForm?: string;
  assignee?: string;
  metadata?: Record<string, unknown>;
  done_when?: DoneWhen;
  due?: string;
  estimate_min?: number;
  parent_id?: string;
  progress?: number;
  write_scope?: string[];
  budget?: Budget;
  work_ids?: string[];
  done_summary?: string;
  closed_at?: number;
}

/** To zadanie w koszu sesji z powiązaniami zdjętymi przy usunięciu. */
interface TrashEntry {
  task: TaskRecord;
  deletedAt: number;
  /** Zadania, które czekały na usunięte zadanie. */
  dependents: string[];
  /** To zadania podrzędne usuniętego zadania. */
  children: string[];
  plan: string;
}

/** To odwzorowanie identyfikatorów na rekordy zadań. */
type TaskMap = Record<string, TaskRecord>;

/** Trwały stan magazynu zadań: wersja formatu, rewizja, następny numer, zadania oraz kosz usuniętych zadań. */
interface StoreState {
  version: 1;
  rev: number;
  next: number;
  tasks: TaskMap;
  trash: TrashEntry[];
}

/** To ustawienia programu zadań odczytywane z konfiguracji produktu. */
interface TasksSettings {
  max: number;
  historyKeep: number;
  listDoneDays: number;
  autoUnblock: boolean;
  boardSync: boolean;
  dedupe: boolean;
  progressBar: boolean;
  requireEvidence: boolean;
  readyLimit: number;
  trashKeep: number;
  lockWaitMs: number;
}

/** To wszystkie dopuszczalne statusy zadania. */
const STATUSES: readonly Status[] = ["pending", "in_progress", "completed", "blocked", "cancelled"];
/** To wszystkie dopuszczalne priorytety zadania, od niskiego do pilnego. */
const PRIORITIES: readonly Priority[] = ["low", "normal", "high", "urgent"];
/** To statusy zadań rozstrzygniętych, czyli zakończonych ukończeniem albo anulowaniem. */
const RESOLVED: readonly Status[] = ["completed", "cancelled"];
/** To statusy zadań otwartych, czyli oczekujących, w toku i zablokowanych. */
const OPEN: readonly Status[] = ["pending", "in_progress", "blocked"];
/** To kolejność statusów przy wyświetlaniu tablicy zadań. */
const BOARD_ORDER: readonly Status[] = ["in_progress", "pending", "blocked", "completed", "cancelled"];
/** Ranga priorytetu przy sortowaniu; mniejsza wartość oznacza wyższy priorytet. */
const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
/** To znaki graficzne oznaczające status zadania w wierszu tablicy. */
const STATUS_MARK: Record<Status, string> = { pending: "○", in_progress: "▶", completed: "✓", blocked: "■", cancelled: "✗" };
/** Nazwa obszaru magazynu sesji, w którym przechowywane są dane programu zadań. */
const AREA = "tasks";
/** To nazwa narzędzia zmiany zadań. */
const TOOL_UPDATE = "TaskUpdate";
const ENV_PREFIX = "DANACO_TOOLS_TASKS_";
/** To największa dopuszczalna liczba znaków metadanych zadania po serializacji. */
const METADATA_MAX_CHARS = 8192;

function envInteger(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const value = Number(env[variableName(ENV_PREFIX, name)]);
  return Number.isInteger(value) && value >= minimum ? value : fallback;
}

function envFlag(env: EnvSource, name: string, fallback: boolean): boolean {
  const value = (env[variableName(ENV_PREFIX, name)] ?? "").trim().toLowerCase();
  if (value === "") return fallback;
  return !["0", "false", "no", "off", "nie"].includes(value);
}

/** To ustawienia Operatora programu `tasks` ze zmiennych `DANACO_TOOLS_TASKS_*`. */
function readTasksSettings(env: EnvSource): TasksSettings {
  return {
    max: envInteger(env, "MAX", 500, 1),
    historyKeep: envInteger(env, "HISTORY_KEEP", 50, 1),
    listDoneDays: envInteger(env, "LIST_DONE_DAYS", 7, 0),
    autoUnblock: envFlag(env, "AUTO_UNBLOCK", true),
    boardSync: envFlag(env, "BOARD_SYNC", true),
    dedupe: envFlag(env, "DEDUPE", false),
    progressBar: envFlag(env, "PROGRESS_BAR", false),
    requireEvidence: envFlag(env, "REQUIRE_EVIDENCE", true),
    readyLimit: envInteger(env, "READY_LIMIT", 10, 1),
    trashKeep: envInteger(env, "TRASH_KEEP", 200, 1),
    lockWaitMs: envInteger(env, "LOCK_WAIT_MS", 250, 0),
  };
}

/** Czy status oznacza zadanie rozwiązane, to jest ukończone albo anulowane. */
function isResolved(status: Status): boolean {
  return RESOLVED.includes(status);
}

/** To numer zadania bez znaku `#` i odstępów. */
function cleanId(value: unknown): string {
  return String(value).trim().replace(/^#/, "");
}

/** To numery zadań posortowane rosnąco liczbowo. */
function sortIds(ids: Iterable<string>): string[] {
  return [...ids].sort((left, right) => Number(left) - Number(right));
}

/** To zapis numerów w wyniku: `#3 #4`. */
function hashed(ids: Iterable<string>): string {
  return [...ids].map((id) => "#" + id).join(" ");
}

export { STATUSES, PRIORITIES, RESOLVED, OPEN, BOARD_ORDER, PRIORITY_RANK, STATUS_MARK, AREA, TOOL_UPDATE, METADATA_MAX_CHARS, readTasksSettings, isResolved, cleanId, sortIds, hashed };
export type { Status, Priority, CommandCriterion, EvidenceCriterion, DoneWhen, Budget, HistoryEntry, TaskRecord, TrashEntry, TaskMap, StoreState, TasksSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
