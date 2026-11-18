// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł grafu zadań. Odpowiada za typy rekordu i stanu, czas ISO, wykrywanie cykli zależności,
// mapę zadań blokowanych, gotowość zadania do podjęcia i widok publiczny zadania.

// --- Typy rekordu zadania i stanu magazynu ---
/** Status zadania; `deleted` jest wyłącznie poleceniem zmiany, nie stanem zapisanym. */
type TaskStatus = "pending" | "in_progress" | "completed" | "blocked" | "cancelled";

/** Priorytet zadania. */
type Priority = "low" | "normal" | "high" | "urgent";

/** Wpis historii zadania: rewizja, czas, zdarzenie albo zmiany i opcjonalny komentarz. */
interface HistoryEntry {
  rev: number;
  ts: string;
  event?: string;
  changes?: Record<string, unknown>;
  comment?: string;
}

/**
 * Rekord zadania w pliku stanu. Pola stałe są zawsze obecne; pola opcjonalne występują tylko
 * z wartością niepustą. Indeks tekstowy pozwala na dostęp po nazwie pola z wejścia narzędzia.
 */
interface TaskRecord {
  id: string;
  subject: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  tags: string[];
  blockedBy: string[];
  created_at: string;
  updated_at: string;
  rev: number;
  grev: number | "pending";
  history: HistoryEntry[];
  activeForm?: string;
  owner?: string;
  done_when?: string;
  due?: string;
  estimate_min?: number;
  progress?: number;
  metadata?: Record<string, unknown>;
  closed_at?: string;
  parent_id?: string;
  done_summary?: string;
  [key: string]: unknown;
}

/** Słownik zadań kluczowany numerem. */
type TaskMap = Record<string, TaskRecord>;

/** Stan magazynu jednej sesji zapisywany w pliku JSON. */
interface StoreState {
  version: number;
  rev: number;
  next_id: number;
  tasks: TaskMap;
  native: Record<string, string>;
}

/** Widok publiczny zadania: rekord bez historii i `grev`, z wyliczonym `blocks`. */
type TaskView = Record<string, unknown> & { id: string; subject: string; status: TaskStatus; blocks: string[]; blockedBy: string[] };

// --- Stałe statusów ---
/** Wszystkie statusy zapisywane w rekordzie. */
const STATUSES: readonly TaskStatus[] = ["pending", "in_progress", "completed", "blocked", "cancelled"];
/** Statusy otwarte. */
const OPEN: readonly TaskStatus[] = ["pending", "in_progress", "blocked"];
/** Statusy zamknięte. */
const RESOLVED: readonly TaskStatus[] = ["completed", "cancelled"];
/** Priorytety w kolejności od najniższego. */
const PRIORITIES: readonly Priority[] = ["low", "normal", "high", "urgent"];
/** Ranga priorytetu do sortowania: pilne najpierw. */
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
/** Wersja schematu pliku stanu. */
const SCHEMA_VERSION = 1;

// --- Czas ---
/** Zapisuje czas w sekundach epoki jako `RRRR-MM-DDTGG:MM:SSZ` (UTC). */
function iso(seconds: number): string {
  return new Date(Math.floor(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

// --- Cykle w grafie zależności ---
/**
 * Szuka cyklu w grafie `zadanie → jego blokady` iteracyjnym DFS z kolorowaniem. Zwraca ścieżkę
 * `[a, b, …, a]` albo `null`; krawędzie do węzłów spoza grafu są pomijane.
 */
function findCycle(deps: Record<string, string[]>): string[] | null {
  const state = new Map<string, number>();
  for (const root of Object.keys(deps)) {
    if (state.get(root)) continue;
    const stack: Array<{ node: string; children: string[]; index: number }> = [{ node: root, children: deps[root] ?? [], index: 0 }];
    const path = [root];
    state.set(root, 1);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      let advanced = false;
      while (frame.index < frame.children.length) {
        const child = frame.children[frame.index++]!;
        if (!(child in deps)) continue;
        if (state.get(child) === 1) return [...path.slice(path.indexOf(child)), child];
        if (!state.get(child)) {
          state.set(child, 1);
          path.push(child);
          stack.push({ node: child, children: deps[child] ?? [], index: 0 });
          advanced = true;
          break;
        }
      }
      if (!advanced) {
        state.set(frame.node, 2);
        path.pop();
        stack.pop();
      }
    }
  }
  return null;
}

/** Komunikat o cyklu: ścieżka strzałkowa i kroki „a waits for b”. */
function cycleMessage(cycle: string[]): string {
  const steps: string[] = [];
  for (let index = 0; index + 1 < cycle.length; index++) steps.push(cycle[index] + " waits for " + cycle[index + 1]);
  return "Dependencies form a cycle (" + cycle.join(" → ") + "): " + steps.join(", ") + ".";
}

// --- Mapa zadań blokowanych i gotowość ---
/** Odwraca `blockedBy`: dla każdego zadania lista zadań, które na nie czekają, rosnąco numerami. */
function blocksMap(tasks: TaskMap): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const id of Object.keys(tasks)) result[id] = [];
  for (const [id, task] of Object.entries(tasks))
    for (const blocker of task.blockedBy) if (blocker in result) result[blocker]!.push(id);
  for (const list of Object.values(result)) list.sort((a, b) => Number(a) - Number(b));
  return result;
}

/** Zadanie `pending`, którego każda blokada jest zakończona, anulowana albo usunięta. */
function isReady(task: TaskRecord, tasks: TaskMap): boolean {
  return task.status === "pending" && task.blockedBy.every((b) => RESOLVED.includes(tasks[b]?.status ?? "completed"));
}

// --- Widok publiczny ---
/**
 * Widok zadania dla narzędzi: bez historii (chyba że `history` to liczba wpisów albo `null` dla
 * całości) i bez `grev` (chyba że `keepRevision`), z wyliczonym `blocks`.
 */
function publicView(task: TaskRecord, tasks: TaskMap, blocks?: Record<string, string[]>, history: number | null = 0, keepRevision = false): TaskView {
  const map = blocks ?? blocksMap(tasks);
  const view: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(task)) {
    if (key === "history" || (key === "grev" && !keepRevision)) continue;
    view[key] = value;
  }
  view["blocks"] = map[task.id] ?? [];
  if (history === null) view["history"] = [...task.history];
  else if (history > 0) view["history"] = task.history.slice(-history);
  return view as TaskView;
}

export { STATUSES, OPEN, RESOLVED, PRIORITIES, PRIORITY_RANK, SCHEMA_VERSION, iso, findCycle, cycleMessage, blocksMap, isReady, publicView };
export type { TaskStatus, Priority, HistoryEntry, TaskRecord, TaskMap, StoreState, TaskView };
