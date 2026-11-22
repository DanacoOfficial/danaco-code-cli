// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: consent (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł prowadzi rejestr próśb o zgodę zgłaszanych przez zadania wykonywane w tle,
//   udostępnia stan prośby oczekującej na rozstrzygnięcie Operatora, powiadamia zarejestrowanych
//   obserwatorów o zmianach stanu oraz utrzymuje zakres oceny prośby w magazynie kontekstu
//   asynchronicznego, dzięki któremu bramka rozpoznaje etap oceny bieżącego zadania w tle.
// Zależności: moduł korzysta z klasy AsyncLocalStorage modułu node:async_hooks.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Stan prośby o zgodę. Wartość „evaluating” oznacza prośbę w trakcie oceny, „awaiting” prośbę
 * oczekującą na rozstrzygnięcie Operatora, „allowed” prośbę zaakceptowaną, a „denied” prośbę
 * odrzuconą.
 */
type ConsentState = "evaluating" | "awaiting" | "allowed" | "denied";

/**
 * Wpis rejestru próśb o zgodę. Pole `id` zawiera unikatowy identyfikator prośby, pole `tool` nazwę
 * narzędzia, pole `sideEffects` opis skutków ubocznych, pole `target` cel operacji, pole `state`
 * bieżący stan prośby, a pole `reason` opcjonalne uzasadnienie rozstrzygnięcia.
 */
interface ConsentEntry {
  id: string;
  tool: string;
  sideEffects: string;
  target: string;
  state: ConsentState;
  reason?: string;
}

/**
 * Funkcja obserwatora rejestru próśb o zgodę wywoływana z kopią wpisu po zmianie jego stanu.
 */
type ConsentListener = (entry: ConsentEntry) => void;

const ID_PREFIX = "consent-";

/**
 * Rejestr próśb o zgodę utrzymujący zbiór wpisów oczekujących na rozstrzygnięcie oraz zbiór
 * obserwatorów powiadamianych o zmianach stanu. Rejestr nadaje każdej prośbie kolejny identyfikator
 * i udostępnia zestaw metod do zakładania, oznaczania i rozstrzygania próśb.
 */
class ConsentLedger {
  readonly #entries = new Map<string, ConsentEntry>();
  readonly #listeners = new Set<ConsentListener>();
  #sequence = 0;

  /**
   * Zakłada nowy wpis prośby o zgodę w stanie oceny i zapamiętuje go w rejestrze.
   *
   * @param request Opis prośby obejmujący nazwę narzędzia, skutki uboczne oraz opcjonalny cel.
   * @returns Utworzony wpis prośby w stanie „evaluating”.
   */
  open(request: { tool: string; sideEffects: string; target?: string }): ConsentEntry {
    this.#sequence += 1;
    const entry: ConsentEntry = { id: ID_PREFIX + this.#sequence, tool: request.tool, sideEffects: request.sideEffects, target: request.target ?? "", state: "evaluating" };
    this.#entries.set(entry.id, entry);
    return entry;
  }

  /**
   * Przenosi wpis prośby ze stanu oceny do stanu oczekiwania na rozstrzygnięcie Operatora i
   * powiadamia obserwatorów. Operacja jest pomijana, gdy wpis nie znajduje się w stanie oceny.
   *
   * @param entry Wpis prośby przenoszony do stanu oczekiwania.
   * @param reason Opcjonalne uzasadnienie zapisywane we wpisie.
   */
  awaiting(entry: ConsentEntry, reason?: string): void {
    if (entry.state !== "evaluating") return;
    entry.state = "awaiting";
    if (reason !== undefined) entry.reason = reason;
    this.#tell(entry);
  }

  /**
   * Rozstrzyga wpis prośby, ustawiając stan „allowed” dla zachowania zezwalającego albo „denied” dla
   * pozostałych zachowań, usuwa wpis z rejestru oraz powiadamia obserwatorów, gdy prośba oczekiwała
   * na rozstrzygnięcie.
   *
   * @param entry Wpis prośby poddawany rozstrzygnięciu.
   * @param behavior Zachowanie rozstrzygające prośbę.
   * @param reason Opcjonalne uzasadnienie zapisywane we wpisie.
   */
  settle(entry: ConsentEntry, behavior: "allow" | "ask" | "deny", reason?: string): void {
    const asked = entry.state === "awaiting";
    entry.state = behavior === "allow" ? "allowed" : "denied";
    if (reason !== undefined) entry.reason = reason;
    this.#entries.delete(entry.id);
    if (asked) this.#tell(entry);
  }

  /**
   * Zwraca kopie wpisów próśb oczekujących na rozstrzygnięcie Operatora.
   *
   * @returns Lista kopii wpisów znajdujących się w stanie oczekiwania.
   */
  pending(): ConsentEntry[] {
    return [...this.#entries.values()].filter((entry) => entry.state === "awaiting").map((entry) => ({ ...entry }));
  }

  /**
   * Rejestruje obserwatora powiadamianego o zmianach stanu próśb.
   *
   * @param listener Funkcja obserwatora wywoływana z kopią zmienionego wpisu.
   * @returns Funkcja wyrejestrowująca obserwatora.
   */
  subscribe(listener: ConsentListener): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #tell(entry: ConsentEntry): void {
    for (const listener of this.#listeners) listener({ ...entry });
  }
}

/** Zakres oceny prośby zadania w tle; funkcja bramki rozpoznaje w nim etap i zgłasza pytanie do rejestru. */
interface WorkScope {
  ledger: ConsentLedger;
  entry: ConsentEntry;
  /** Kontekst, który oceniał prośbę. */
  gate?: unknown;
}

const workScope = new AsyncLocalStorage<WorkScope>();

/**
 * Zwraca zakres oceny prośby zadania w tle powiązany z bieżącym kontekstem asynchronicznym.
 *
 * @returns Bieżący zakres oceny prośby albo wartość undefined poza zakresem oceny.
 */
function currentWorkScope(): WorkScope | undefined {
  return workScope.getStore();
}

/**
 * Uruchamia podaną funkcję asynchroniczną w obrębie wskazanego zakresu oceny prośby zadania w tle,
 * udostępniając ten zakres przez magazyn kontekstu asynchronicznego przez cały czas jej działania.
 *
 * @param scope Zakres oceny prośby udostępniany na czas działania funkcji.
 * @param run Funkcja asynchroniczna wykonywana w obrębie zakresu.
 * @returns Obietnica wyniku wykonanej funkcji.
 */
function inWorkScope<T>(scope: WorkScope, run: () => Promise<T>): Promise<T> {
  return workScope.run(scope, run);
}

export { ConsentLedger, currentWorkScope, inWorkScope };
export type { ConsentEntry, ConsentListener, ConsentState, WorkScope };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
