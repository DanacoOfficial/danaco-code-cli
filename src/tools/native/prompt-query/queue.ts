// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { SessionStore, systemClock } from "../core/index.ts";
import type { Clock, EnvSource, SessionAccess } from "../core/index.ts";
import { addItems, clearScope, editItem, locate, moveItem, moveToEdge, reorder, requeue, skipItem, swapItems, withdraw } from "./model.ts";
import type { PromptItem, QueueLimits, QueueState, Scope } from "./model.ts";
import { QueueStore } from "./store.ts";

interface QueueOptions {
  /** Środowisko z `DANACO_SESSION` i ustawieniami `DANACO_TOOLS_PROMPT_QUERY_*`. */
  env: EnvSource;
  clock?: Clock;
  /** Magazyn katalogu sesji; domyślnie tworzony z `env`. */
  session?: SessionAccess;
}

/** Wynik zmiany: pozycje, których dotyczyła, i stan kolejki po zapisie. */
interface Change {
  items: PromptItem[];
  state: QueueState;
}

type Mutation = (state: QueueState, now: number, limits: QueueLimits) => PromptItem[];

/** Kolejka promptów Operatora jednej sesji; każda zmiana jest transakcją pod blokadą. */
class PromptQueue {
  readonly store: QueueStore;
  readonly clock: Clock;

  constructor(options: QueueOptions) {
    this.clock = options.clock ?? systemClock;
    this.store = new QueueStore(options.session ?? new SessionStore(options.env), this.clock, options.env);
  }

  snapshot(): QueueState {
    return this.store.read();
  }

  /** Liczba pozycji oczekujących i stan wstrzymania; jedyny odczyt dostępny bez roli Operatora. */
  count(): { pending: number; paused: boolean } {
    const state = this.store.read();
    return { pending: state.pending.length, paused: state.paused };
  }

  show(reference: string): { item: PromptItem; number: number | null } {
    return locate(this.store.read(), reference);
  }

  /** Dodaje pozycje; `origin` podaje wyłącznie kod przyjmujący wywołanie asystenta, domyślnie pochodzeniem jest Operator. */
  add(contents: readonly string[], position?: number, origin?: string): Promise<Change> {
    return this.#change((state, now, limits) => addItems(state, contents, position, now, limits, origin));
  }

  move(reference: string, position: number): Promise<Change> {
    return this.#change((state) => [moveItem(state, reference, position)]);
  }

  first(reference: string): Promise<Change> {
    return this.#change((state) => [moveToEdge(state, reference, "first")]);
  }

  last(reference: string): Promise<Change> {
    return this.#change((state) => [moveToEdge(state, reference, "last")]);
  }

  swap(left: string, right: string): Promise<Change> {
    return this.#change((state) => swapItems(state, left, right));
  }

  order(references: readonly string[]): Promise<Change> {
    return this.#change((state) => {
      reorder(state, references);
      return [...state.pending];
    });
  }

  edit(reference: string, content: string): Promise<Change> {
    return this.#change((state, now, limits) => [editItem(state, reference, content, now, limits)]);
  }

  remove(references: readonly string[]): Promise<Change> {
    return this.#change((state, now, limits) => withdraw(state, references, "removed", now, limits));
  }

  skip(reference?: string): Promise<Change> {
    return this.#change((state, now, limits) => [skipItem(state, reference, now, limits)]);
  }

  requeue(reference: string, position?: number): Promise<Change> {
    return this.#change((state, now, limits) => [requeue(state, reference, position, now, limits)]);
  }

  async clear(scope: Scope): Promise<{ queue: number; history: number; state: QueueState }> {
    return this.store.transact((state, now) => ({ ...clearScope(state, scope, now, this.store.settings), state }));
  }

  /** Wstrzymuje albo wznawia wydawanie; kolejkę nadal można zmieniać. */
  pause(paused: boolean): Promise<Change> {
    return this.#change((state) => {
      state.paused = paused;
      return [];
    });
  }

  #change(mutation: Mutation): Promise<Change> {
    return this.store.transact((state, now) => ({ items: mutation(state, now, this.store.settings), state }));
  }
}

export { PromptQueue };
export type { QueueOptions, Change };
