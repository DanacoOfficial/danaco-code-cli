// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/queue (kolejka promptów Operatora).
// Odpowiedzialność: moduł realizuje operacje na kolejce promptów jednej sesji: odczyt, dodawanie, zmianę
//   kolejności, edycję, usuwanie, pomijanie, ponowne wstawianie, czyszczenie oraz
//   wstrzymywanie wydawania. Każda zmiana jest wykonywana jako transakcja pod blokadą.
// Zależności: moduł rdzenia narzędzi (sesja, zegar), moduł modelu kolejki oraz moduł magazynu stanu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { SessionStore, systemClock } from "../core/index.ts";
import type { Clock, EnvSource, SessionAccess } from "../core/index.ts";
import { addItems, clearScope, editItem, locate, moveItem, moveToEdge, reorder, requeue, skipItem, swapItems, withdraw } from "./model.ts";
import type { PromptItem, QueueLimits, QueueState, Scope } from "./model.ts";
import { QueueStore } from "./store.ts";

/**
 * Opcje utworzenia kolejki: środowisko z katalogiem sesji i ustawieniami
 * DANACO_TOOLS_PROMPT_QUERY_*, opcjonalny zegar oraz opcjonalny magazyn katalogu sesji.
 */
interface QueueOptions {
  /** Środowisko z `DANACO_SESSION` i ustawieniami `DANACO_TOOLS_PROMPT_QUERY_*`. */
  env: EnvSource;
  clock?: Clock;
  /** Magazyn katalogu sesji; domyślnie tworzony z `env`. */
  session?: SessionAccess;
}

/**
 * Wynik zmiany: pozycje, których dotyczyła, oraz stan kolejki po zapisie.
 */
interface Change {
  items: PromptItem[];
  state: QueueState;
}

type Mutation = (state: QueueState, now: number, limits: QueueLimits) => PromptItem[];

/**
 * Kolejka promptów Operatora jednej sesji; każda zmiana jest transakcją wykonywaną pod blokadą.
 */
class PromptQueue {
  readonly store: QueueStore;
  readonly clock: Clock;

  /**
   * Tworzy kolejkę powiązaną z magazynem stanu sesji.
   *
   * @param options opcje kolejki.
   */
  constructor(options: QueueOptions) {
    this.clock = options.clock ?? systemClock;
    this.store = new QueueStore(options.session ?? new SessionStore(options.env), this.clock, options.env);
  }

  /**
   * Odczytuje bieżący stan kolejki.
   *
   * @returns Stan kolejki po weryfikacji pieczęci.
   * @throws ToolError o kodzie state_corrupt, gdy plik stanu jest uszkodzony.
   */
  snapshot(): QueueState {
    return this.store.read();
  }

  /**
   * Zwraca liczbę pozycji oczekujących i stan wstrzymania; jest to jedyny odczyt dostępny bez roli
   * Operatora.
   *
   * @returns Obiekt z liczbą pozycji oczekujących i znacznikiem wstrzymania.
   */
  count(): { pending: number; paused: boolean } {
    const state = this.store.read();
    return { pending: state.pending.length, paused: state.paused };
  }

  /**
   * Zwraca pozycję z kolejki albo z historii wraz z jej numerem kolejnym.
   *
   * @param reference identyfikator prompt-N albo numer kolejny.
   * @returns Pozycja oraz numer kolejny (null poza kolejką).
   * @throws ToolError o kodzie not_found, gdy pozycja nie istnieje.
   */
  show(reference: string): { item: PromptItem; number: number | null } {
    return locate(this.store.read(), reference);
  }

  /**
   * Dodaje pozycje do kolejki; pochodzenie treści podaje wyłącznie kod przyjmujący wywołanie
   * asystenta, a domyślnie jest nim Operator.
   *
   * @param contents treści dodawanych pozycji.
   * @param position miejsce docelowe liczone od 1; domyślnie koniec kolejki.
   * @param origin pochodzenie treści.
   * @returns Zmiana z dodanymi pozycjami i stanem kolejki.
   * @throws ToolError, gdy treść jest pusta, zbyt długa albo kolejka jest pełna.
   */
  add(contents: readonly string[], position?: number, origin?: string): Promise<Change> {
    return this.#change((state, now, limits) => addItems(state, contents, position, now, limits, origin));
  }

  /**
   * Przenosi pozycję na wskazane miejsce.
   *
   * @param reference wskazanie pozycji.
   * @param position miejsce docelowe liczone od 1.
   * @returns Zmiana z przeniesioną pozycją.
   * @throws ToolError, gdy wskazanie lub miejsce są niepoprawne.
   */
  move(reference: string, position: number): Promise<Change> {
    return this.#change((state) => [moveItem(state, reference, position)]);
  }

  /**
   * Przenosi pozycję na początek kolejki.
   *
   * @param reference wskazanie pozycji.
   * @returns Zmiana z przeniesioną pozycją.
   * @throws ToolError, gdy wskazanie jest niepoprawne.
   */
  first(reference: string): Promise<Change> {
    return this.#change((state) => [moveToEdge(state, reference, "first")]);
  }

  /**
   * Przenosi pozycję na koniec kolejki.
   *
   * @param reference wskazanie pozycji.
   * @returns Zmiana z przeniesioną pozycją.
   * @throws ToolError, gdy wskazanie jest niepoprawne.
   */
  last(reference: string): Promise<Change> {
    return this.#change((state) => [moveToEdge(state, reference, "last")]);
  }

  /**
   * Zamienia miejscami dwie pozycje oczekujące.
   *
   * @param left wskazanie pierwszej pozycji.
   * @param right wskazanie drugiej pozycji.
   * @returns Zmiana z obiema pozycjami.
   * @throws ToolError, gdy wskazania są niepoprawne albo identyczne.
   */
  swap(left: string, right: string): Promise<Change> {
    return this.#change((state) => swapItems(state, left, right));
  }

  /**
   * Ustawia całą kolejność od nowa; lista musi wymieniać każdą pozycję oczekującą dokładnie raz.
   *
   * @param references wskazania wszystkich pozycji w nowej kolejności.
   * @returns Zmiana ze stanem kolejki po przestawieniu.
   * @throws ToolError, gdy lista jest niepełna albo zawiera powtórzenia.
   */
  order(references: readonly string[]): Promise<Change> {
    return this.#change((state) => {
      reorder(state, references);
      return [...state.pending];
    });
  }

  /**
   * Zmienia treść pozycji oczekującej; pochodzeniem treści staje się Operator.
   *
   * @param reference wskazanie pozycji.
   * @param content nowa treść.
   * @returns Zmiana z edytowaną pozycją.
   * @throws ToolError, gdy pozycja nie istnieje albo treść jest niepoprawna.
   */
  edit(reference: string, content: string): Promise<Change> {
    return this.#change((state, now, limits) => [editItem(state, reference, content, now, limits)]);
  }

  /**
   * Zdejmuje pozycje z kolejki; wpisy pozostają w historii jako usunięte.
   *
   * @param references wskazania pozycji.
   * @returns Zmiana z usuniętymi pozycjami.
   * @throws ToolError, gdy wskazanie jest niepoprawne.
   */
  remove(references: readonly string[]): Promise<Change> {
    return this.#change((state, now, limits) => withdraw(state, references, "removed", now, limits));
  }

  /**
   * Pomija wskazaną pozycję albo, bez wskazania, pierwszą w kolejce.
   *
   * @param reference opcjonalne wskazanie pozycji.
   * @returns Zmiana z pominiętą pozycją.
   * @throws ToolError o kodzie queue_empty, gdy kolejka jest pusta.
   */
  skip(reference?: string): Promise<Change> {
    return this.#change((state, now, limits) => [skipItem(state, reference, now, limits)]);
  }

  /**
   * Wstawia do kolejki nową pozycję o treści pozycji z historii.
   *
   * @param reference wskazanie pozycji z historii.
   * @param position miejsce docelowe liczone od 1.
   * @returns Zmiana z nową pozycją.
   * @throws ToolError, gdy pozycja nie istnieje w historii albo kolejka jest pełna.
   */
  requeue(reference: string, position?: number): Promise<Change> {
    return this.#change((state, now, limits) => [requeue(state, reference, position, now, limits)]);
  }

  /**
   * Czyści kolejkę, historię albo jedno i drugie.
   *
   * @param scope zakres czyszczenia.
   * @returns Liczby usuniętych pozycji kolejki i historii oraz stan po zmianie.
   */
  async clear(scope: Scope): Promise<{ queue: number; history: number; state: QueueState }> {
    return this.store.transact((state, now) => ({ ...clearScope(state, scope, now, this.store.settings), state }));
  }

  /**
   * Wstrzymuje albo wznawia wydawanie pozycji; kolejkę nadal można zmieniać.
   *
   * @param paused prawda wstrzymuje wydawanie.
   * @returns Zmiana bez pozycji ze stanem kolejki.
   */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
