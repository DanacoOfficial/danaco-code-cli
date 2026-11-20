// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";

type ItemState = "pending" | "released" | "skipped" | "removed";
type Scope = "queue" | "history" | "all";

/** Pozycja kolejki: identyfikator stały, numer kolejny wynika z miejsca w tablicy `pending`. */
interface PromptItem {
  id: string;
  content: string;
  state: ItemState;
  added_at: number;
  updated_at: number | null;
  /** Chwila opuszczenia kolejki: wydania, pominięcia albo usunięcia. */
  closed_at: number | null;
  released_turn: string | null;
  delivered_at: number | null;
  /** Trwałe pochodzenie treści: `operator` albo nazwa narzędzia asystenta, który dodał pozycję (`SubcorAssist`). */
  origin: string;
  /** Identyfikator pozycji źródłowej przy ponownym wstawieniu. */
  source: string | null;
}

interface QueueState {
  version: 1;
  counter: number;
  turn_counter: number;
  paused: boolean;
  pending: PromptItem[];
  history: PromptItem[];
  /** Identyfikatory tur, po których wydano pozycję. */
  turns: string[];
}

interface QueueLimits {
  queueMax: number;
  contentMax: number;
  historyMax: number;
}

const ID_PATTERN = /^prompt-[0-9]+$/;
const NUMBER_PATTERN = /^[1-9][0-9]*$/;
const REFERENCE_PATTERN = "^(prompt-[0-9]+|[1-9][0-9]*)$";
const TURNS_KEPT = 512;
/** Pochodzenie pozycji dodanej poleceniem Operatora. */
const OPERATOR_ORIGIN = "operator";

function emptyState(): QueueState {
  return { version: 1, counter: 0, turn_counter: 0, paused: false, pending: [], history: [], turns: [] };
}

function notFound(reference: string, where: string): ToolError {
  return new ToolError("not_found", "Brak pozycji " + reference + " w " + where + ".", "Sprawdź wykaz poleceniem list.");
}

/** Indeks pozycji oczekującej wskazanej identyfikatorem albo bieżącym numerem kolejnym. */
function pendingIndex(state: QueueState, reference: string): number {
  if (NUMBER_PATTERN.test(reference)) {
    const index = Number(reference) - 1;
    if (index >= state.pending.length) throw notFound("nr " + reference, "kolejce");
    return index;
  }
  if (!ID_PATTERN.test(reference)) throw new ToolError("invalid_argument", "Niepoprawne wskazanie pozycji: " + reference + ".", "Podaj identyfikator prompt-N albo numer kolejny.");
  const index = state.pending.findIndex((item) => item.id === reference);
  if (index < 0) throw notFound(reference, "kolejce");
  return index;
}

/** Pozycje oczekujące dla listy wskazań; numery odnoszą się do kolejności sprzed zmiany. */
function pendingItems(state: QueueState, references: readonly string[]): PromptItem[] {
  const found = references.map((reference) => state.pending[pendingIndex(state, reference)] as PromptItem);
  if (new Set(found).size !== found.length) throw new ToolError("invalid_argument", "Ta sama pozycja została wskazana więcej niż raz.");
  return found;
}

function historyItem(state: QueueState, reference: string): PromptItem {
  const found = state.history.find((item) => item.id === reference);
  if (found === undefined) throw notFound(reference, "historii");
  return found;
}

/** Pozycja z kolejki albo historii oraz jej numer kolejny (`null` poza kolejką). */
function locate(state: QueueState, reference: string): { item: PromptItem; number: number | null } {
  if (NUMBER_PATTERN.test(reference) || state.pending.some((item) => item.id === reference)) {
    const index = pendingIndex(state, reference);
    return { item: state.pending[index] as PromptItem, number: index + 1 };
  }
  return { item: historyItem(state, reference), number: null };
}

function checkContent(content: string, limits: QueueLimits): string {
  if (content.trim() === "") throw new ToolError("invalid_argument", "Treść pozycji jest pusta.");
  if (content.length > limits.contentMax) throw new ToolError("content_too_long", "Treść pozycji ma " + content.length + " zn., limit " + limits.contentMax + ".");
  return content;
}

function insertIndex(state: QueueState, position: number | undefined): number {
  if (position === undefined) return state.pending.length;
  if (!Number.isInteger(position) || position < 1) throw new ToolError("invalid_argument", "Miejsce docelowe musi być liczbą całkowitą od 1.");
  return Math.min(position - 1, state.pending.length);
}

function checkRoom(state: QueueState, added: number, limits: QueueLimits): void {
  if (state.pending.length + added > limits.queueMax) throw new ToolError("queue_full", "Kolejka pomieści najwyżej " + limits.queueMax + " pozycji.");
}

function newItem(state: QueueState, content: string, now: number, origin: string, source: string | null): PromptItem {
  state.counter += 1;
  return { id: "prompt-" + state.counter, content, state: "pending", added_at: now, updated_at: null, closed_at: null, released_turn: null, delivered_at: null, origin, source };
}

/** Dodaje pozycje w podanej kolejności od miejsca docelowego (domyślnie na końcu); `origin` zapisuje pochodzenie treści. */
function addItems(state: QueueState, contents: readonly string[], position: number | undefined, now: number, limits: QueueLimits, origin: string = OPERATOR_ORIGIN): PromptItem[] {
  if (contents.length === 0) throw new ToolError("invalid_argument", "Brak treści do dodania.");
  checkRoom(state, contents.length, limits);
  const checked = contents.map((content) => checkContent(content, limits));
  const index = insertIndex(state, position);
  const created = checked.map((content) => newItem(state, content, now, origin, null));
  state.pending.splice(index, 0, ...created);
  return created;
}

/** Przenosi pozycję na wskazane miejsce; pozostałe zachowują wzajemną kolejność. */
function moveItem(state: QueueState, reference: string, position: number): PromptItem {
  const index = pendingIndex(state, reference);
  const target = insertIndex(state, position);
  const [item] = state.pending.splice(index, 1) as [PromptItem];
  state.pending.splice(Math.min(target, state.pending.length), 0, item);
  return item;
}

function moveToEdge(state: QueueState, reference: string, edge: "first" | "last"): PromptItem {
  return moveItem(state, reference, edge === "first" ? 1 : state.pending.length);
}

function swapItems(state: QueueState, left: string, right: string): [PromptItem, PromptItem] {
  const first = pendingIndex(state, left);
  const second = pendingIndex(state, right);
  if (first === second) throw new ToolError("invalid_argument", "Zamiana wymaga dwóch różnych pozycji.");
  const [a, b] = [state.pending[first] as PromptItem, state.pending[second] as PromptItem];
  state.pending[first] = b;
  state.pending[second] = a;
  return [a, b];
}

/** Ustawia całą kolejność od nowa; lista musi wymienić każdą pozycję oczekującą dokładnie raz. */
function reorder(state: QueueState, references: readonly string[]): void {
  const ordered = pendingItems(state, references);
  if (ordered.length !== state.pending.length)
    throw new ToolError("invalid_argument", "Nowa kolejność wymienia " + ordered.length + " z " + state.pending.length + " pozycji.", "Podaj wszystkie pozycje kolejki.");
  state.pending = ordered;
}

/** Zmienia treść pozycji; zmienia ją wyłącznie Operator, więc pochodzeniem treści staje się Operator. */
function editItem(state: QueueState, reference: string, content: string, now: number, limits: QueueLimits): PromptItem {
  const item = state.pending[pendingIndex(state, reference)] as PromptItem;
  item.content = checkContent(content, limits);
  item.origin = OPERATOR_ORIGIN;
  item.updated_at = now;
  return item;
}

function close(state: QueueState, items: readonly PromptItem[], outcome: Exclude<ItemState, "pending">, now: number, limits: QueueLimits): void {
  state.pending = state.pending.filter((item) => !items.includes(item));
  for (const item of items) {
    item.state = outcome;
    item.closed_at = now;
    state.history.push(item);
  }
  if (state.history.length > limits.historyMax) state.history.splice(0, state.history.length - limits.historyMax);
}

/** Zdejmuje pozycje z kolejki bez wydania i zapisuje je w historii ze stanem `removed` albo `skipped`. */
function withdraw(state: QueueState, references: readonly string[], outcome: "removed" | "skipped", now: number, limits: QueueLimits): PromptItem[] {
  const items = pendingItems(state, references);
  close(state, items, outcome, now, limits);
  return items;
}

/** Pomija wskazaną pozycję, a bez wskazania pierwszą w kolejce. */
function skipItem(state: QueueState, reference: string | undefined, now: number, limits: QueueLimits): PromptItem {
  if (state.pending.length === 0) throw new ToolError("queue_empty", "Kolejka jest pusta.");
  return withdraw(state, [reference ?? "1"], "skipped", now, limits)[0] as PromptItem;
}

/** Czyści kolejkę (pozycje trafiają do historii jako usunięte), historię albo jedno i drugie. */
function clearScope(state: QueueState, scope: Scope, now: number, limits: QueueLimits): { queue: number; history: number } {
  const cleared = { queue: scope === "history" ? 0 : state.pending.length, history: scope === "queue" ? 0 : state.history.length };
  if (scope !== "history") close(state, [...state.pending], "removed", now, limits);
  if (scope !== "queue") state.history = [];
  return cleared;
}

/** Wstawia do kolejki nową pozycję o treści i pochodzeniu pozycji z historii; wpis historii pozostaje. */
function requeue(state: QueueState, reference: string, position: number | undefined, now: number, limits: QueueLimits): PromptItem {
  const source = historyItem(state, reference);
  checkRoom(state, 1, limits);
  const index = insertIndex(state, position);
  const item = newItem(state, source.content, now, source.origin, source.id);
  state.pending.splice(index, 0, item);
  return item;
}

/** Wydaje pierwszą pozycję kolejki po turze `turn`; przenosi ją do historii i zapamiętuje turę. */
function releaseFirst(state: QueueState, turn: string, now: number, limits: QueueLimits): PromptItem | null {
  const item = state.pending[0];
  if (item === undefined) return null;
  item.released_turn = turn;
  close(state, [item], "released", now, limits);
  state.turns.push(turn);
  if (state.turns.length > TURNS_KEPT) state.turns.splice(0, state.turns.length - TURNS_KEPT);
  return item;
}

function isItem(value: unknown): value is PromptItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item["id"] === "string" && typeof item["content"] === "string" && typeof item["state"] === "string" && typeof item["added_at"] === "number";
}

function itemList(value: unknown): value is PromptItem[] {
  return Array.isArray(value) && value.every(isItem);
}

/** Pozycja sprzed wprowadzenia pochodzenia: pole `origin` niosło źródło ponownego wstawienia, a treść pochodziła od Operatora. */
function upgradeItem(item: PromptItem): void {
  const legacy = item as { origin?: string | null; source?: string | null };
  if (legacy.source !== undefined) return;
  legacy.source = typeof legacy.origin === "string" && ID_PATTERN.test(legacy.origin) ? legacy.origin : null;
  legacy.origin = OPERATOR_ORIGIN;
}

/** Sprawdza kształt stanu odczytanego z pliku; stan niepoprawny daje `null`. */
function parseState(text: string): QueueState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const state = raw as Record<string, unknown>;
  const numbers = typeof state["counter"] === "number" && typeof state["turn_counter"] === "number";
  const lists = itemList(state["pending"]) && itemList(state["history"]) && Array.isArray(state["turns"]);
  if (state["version"] !== 1 || !numbers || !lists || typeof state["paused"] !== "boolean") return null;
  const parsed = raw as QueueState;
  for (const item of [...parsed.pending, ...parsed.history]) upgradeItem(item);
  return parsed;
}

export { ID_PATTERN, REFERENCE_PATTERN, OPERATOR_ORIGIN, emptyState, pendingIndex, locate, addItems, moveItem, moveToEdge, swapItems, reorder, editItem, withdraw, skipItem, clearScope, requeue, releaseFirst, parseState };
export type { ItemState, Scope, PromptItem, QueueState, QueueLimits };
