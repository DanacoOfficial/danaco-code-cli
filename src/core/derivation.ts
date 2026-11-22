// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: derivation (sektor core Danaco Code).
// Odpowiedzialność: moduł buduje graf derywacji magazynów stanu sesji, wyznacza kolejność
//   topologiczną według zadeklarowanych zależności, wykrywa cykle zależności, przelicza magazyny
//   pochodne po zmianie ich zależności oraz wyjaśnia łańcuchy zależności wskazanego magazynu.
// Zależności: typ `EnvelopedEvent` z modułu zdarzeń, typy magazynu z modułu `store` oraz klasy
//   błędów `CoreError` i `UnknownStore`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvelopedEvent } from "./event.ts";
import type { StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { CoreError, UnknownStore } from "./errors.ts";

/** Magazyn stanu w postaci używanej przez graf derywacji, o niesparametryzowanym typie stanu. */
type GraphStore = StateStore<unknown, StoreEvent, StoreCommand, ViewModel>;

/**
 * Graf derywacji magazynów. Pole `order` zawiera identyfikatory magazynów w kolejności
 * topologicznej, pole `dependents` odwzorowuje każdy magazyn na magazyny od niego zależne, a pole
 * `ranks` zawiera rangę topologiczną każdego magazynu.
 */
interface DerivationGraph {
  readonly order: readonly string[];
  readonly dependents: ReadonlyMap<string, readonly string[]>;
  readonly ranks: ReadonlyMap<string, number>;
}

/**
 * Wynik przeliczenia magazynów pochodnych. Pole `states` zawiera zaktualizowane stany magazynów,
 * pole `touched` identyfikatory magazynów, których stan uległ zmianie, a pole `passes` liczbę
 * wykonanych wywołań procedury derywacji.
 */
interface DerivationResult {
  readonly states: Map<string, unknown>;
  readonly touched: readonly string[];
  readonly passes: number;
}

/** Kod maszynowy błędu zgłaszanego po wykryciu cyklu zależności między magazynami. */
const CYCLE_CODE = "ERR_CORE_DERIVATION_CYCLE";

/**
 * Buduje graf derywacji na podstawie zadeklarowanych zależności magazynów.
 *
 * Procedura wyznacza rangę topologiczną każdego magazynu, porządkuje magazyny według rangi oraz
 * tworzy odwzorowanie magazynów zależnych.
 *
 * @param stores Lista magazynów wraz z ich deklaracjami zależności.
 * @returns Graf derywacji z kolejnością topologiczną, magazynami zależnymi oraz rangami.
 * @throws UnknownStore, gdy magazyn deklaruje zależność od nieznanego magazynu.
 * @throws CoreError o kodzie `ERR_CORE_DERIVATION_CYCLE`, gdy zależności tworzą cykl.
 */
function buildDerivationGraph(stores: readonly GraphStore[]): DerivationGraph {
  const byId = new Map<string, GraphStore>();
  for (const store of stores) byId.set(store.id, store);
  for (const store of stores) for (const dependency of store.dependsOn ?? []) if (!byId.has(dependency)) throw new UnknownStore(dependency);
  const ranks = new Map<string, number>();
  const visiting: string[] = [];
  const rankOf = (id: string): number => {
    const known = ranks.get(id);
    if (known !== undefined) return known;
    const position = visiting.indexOf(id);
    if (position !== -1) throw new CoreError(CYCLE_CODE, `Store dependency cycle: ${[...visiting.slice(position), id].join(" -> ")}`);
    visiting.push(id);
    let rank = 0;
    for (const dependency of byId.get(id)?.dependsOn ?? []) rank = Math.max(rank, rankOf(dependency) + 1);
    visiting.pop();
    ranks.set(id, rank);
    return rank;
  };
  for (const store of stores) rankOf(store.id);
  const order = stores.map((store) => store.id).sort((a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0));
  const dependents = new Map<string, string[]>();
  for (const store of stores) dependents.set(store.id, []);
  for (const id of order) for (const dependency of byId.get(id)?.dependsOn ?? []) dependents.get(dependency)?.push(id);
  return { order, dependents, ranks };
}

/**
 * Przelicza magazyny pochodne po zdarzeniu, respektując kolejność topologiczną grafu.
 *
 * Magazyn pochodny jest przeliczany, gdy nie ma zależności albo gdy zmieniła się którakolwiek z
 * jego zależności. Zmiana stanu magazynu wyzwala przeliczenie magazynów od niego zależnych.
 *
 * @param graph Graf derywacji wyznaczający kolejność przeliczania.
 * @param stores Lista magazynów biorących udział w derywacji.
 * @param states Aktualne stany magazynów przed przeliczeniem.
 * @param event Zdarzenie wyzwalające przeliczenie, przekazywane procedurom derywacji.
 * @param seedChanged Początkowy zbiór magazynów uznanych za zmienione.
 * @returns Wynik zawierający zaktualizowane stany, magazyny zmienione oraz liczbę przeliczen.
 */
function runDerivations(graph: DerivationGraph, stores: readonly GraphStore[], states: ReadonlyMap<string, unknown>, event: EnvelopedEvent, seedChanged: Iterable<string> = []): DerivationResult {
  const byId = new Map<string, GraphStore>();
  for (const store of stores) byId.set(store.id, store);
  const next = new Map(states);
  const touched: string[] = [];
  const changed = new Set<string>(seedChanged);
  let passes = 0;
  for (const id of graph.order) {
    const store = byId.get(id);
    if (!store?.derive) continue;
    const dependencies = store.dependsOn ?? [];
    const triggered = dependencies.length === 0 || dependencies.some((dependency) => changed.has(dependency));
    if (!triggered) continue;
    const current = next.get(id);
    const derived = store.derive(current, { states: next, event });
    passes++;
    if (derived === current) continue;
    next.set(id, derived);
    changed.add(id);
    touched.push(id);
  }
  return { states: next, touched, passes };
}

/**
 * Wyjaśnia łańcuchy zależności prowadzące do wskazanego magazynu.
 *
 * Procedura przechodzi zależności magazynu w głąb i zwraca wszystkie ścieżki od magazynu do
 * magazynów bez zależności.
 *
 * @param graph Graf derywacji; parametr zachowany dla spójności interfejsu.
 * @param stores Lista magazynów wraz z ich zależnościami.
 * @param storeId Identyfikator magazynu, dla którego wyjaśniane są łańcuchy zależności.
 * @returns Lista łańcuchów zależności; każdy łańcuch jest listą identyfikatorów magazynów.
 * @throws UnknownStore, gdy wskazany magazyn nie istnieje.
 */
function explainDerivation(graph: DerivationGraph, stores: readonly GraphStore[], storeId: string): readonly (readonly string[])[] {
  const byId = new Map<string, GraphStore>();
  for (const store of stores) byId.set(store.id, store);
  if (!byId.has(storeId)) throw new UnknownStore(storeId);
  const chains: string[][] = [];
  const walk = (id: string, path: string[]): void => {
    const dependencies = byId.get(id)?.dependsOn ?? [];
    if (dependencies.length === 0) {
      chains.push(path);
      return;
    }
    for (const dependency of dependencies) walk(dependency, [...path, dependency]);
  };
  walk(storeId, [storeId]);
  return chains;
}

/**
 * Wyznacza plan przeliczenia magazynów po zmianie wskazanych magazynów.
 *
 * Procedura wyznacza domknięcie magazynów zależnych od magazynów zmienionych i zwraca je w
 * kolejności topologicznej grafu.
 *
 * @param graph Graf derywacji wyznaczający zależności oraz kolejność.
 * @param changed Identyfikatory magazynów, których stan uległ zmianie.
 * @returns Identyfikatory magazynów do przeliczenia w kolejności topologicznej.
 * @throws UnknownStore, gdy któryś ze zmienionych magazynów nie występuje w grafie.
 */
function derivationPlan(graph: DerivationGraph, changed: readonly string[]): readonly string[] {
  for (const id of changed) if (!graph.dependents.has(id)) throw new UnknownStore(id);
  const affected = new Set<string>();
  const queue = [...changed];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const dependent of graph.dependents.get(id) ?? []) {
      if (affected.has(dependent)) continue;
      affected.add(dependent);
      queue.push(dependent);
    }
  }
  return graph.order.filter((id) => affected.has(id));
}

export { CYCLE_CODE, buildDerivationGraph, runDerivations, explainDerivation, derivationPlan };
export type { GraphStore, DerivationGraph, DerivationResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
