// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł grafu derywacji. Odpowiada za zależności między store'ami zadeklarowane polem dependsOn:
// buduje porządek topologiczny, przelicza derywacje w jednym takcie po każdym zdarzeniu tak, aby
// żaden store nie czytał nieaktualnego stanu zależności, oraz objaśnia operatorowi łańcuchy
// zależności i plan przeliczeń po zmianie wskazanych store'ów.

import type { EnvelopedEvent } from "./event.ts";
import type { StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { CoreError, UnknownStore } from "./errors.ts";

// --- Typy grafu i wyniku taktu derywacji ---
/**
 * Store o wymazanych parametrach typów; graf operuje tylko na identyfikatorze, dependsOn i derive.
 */
type GraphStore = StateStore<unknown, StoreEvent, StoreCommand, ViewModel>;

/**
 * Graf derywacji: `order` to porządek topologiczny (przy równej randze kolejność rejestracji),
 * `dependents` mapuje store na store'y zależne od niego, `ranks` podaje głębokość od korzeni.
 */
interface DerivationGraph {
  readonly order: readonly string[];
  readonly dependents: ReadonlyMap<string, readonly string[]>;
  readonly ranks: ReadonlyMap<string, number>;
}

/**
 * Wynik jednego taktu: nowa mapa stanów (skopiowane tylko zmienione wpisy), lista store'ów,
 * których stan się zmienił, oraz liczba wywołań derive w tym takcie.
 */
interface DerivationResult {
  readonly states: Map<string, unknown>;
  readonly touched: readonly string[];
  readonly passes: number;
}

/** Kod błędu zgłaszanego, gdy zależności store'ów tworzą cykl. */
const CYCLE_CODE = "ERR_CORE_DERIVATION_CYCLE";

// --- Budowa grafu: walidacja zależności, wykrycie cyklu, porządek topologiczny i rangi ---
/**
 * Buduje graf z listy store'ów w kolejności rejestracji. Brak store'a wskazanego w dependsOn
 * zgłasza UnknownStore; cykl zgłasza CoreError z kodem ERR_CORE_DERIVATION_CYCLE i ścieżką cyklu.
 * Porządek jest stabilny: store'y o tej samej randze zachowują kolejność rejestracji.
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

// --- Jeden takt derywacji po zdarzeniu ---
/**
 * Przelicza derywacje w porządku topologicznym. Store z derive jest wywoływany, gdy w tym takcie
 * zmienił się stan którejś z jego zależności albo gdy nie ma zależności. Zmiana wykrywana jest
 * przez porównanie referencji, więc derive zwracające ten sam obiekt nie propaguje dalej.
 * Store bez derive jest pomijany. Wejściowa mapa stanów pozostaje nienaruszona.
 * Parametr seedChanged wskazuje store'y zmienione wcześniej w tym takcie (np. przez redukcję),
 * tak aby ich zależne przeliczyły się w tym samym takcie.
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

// --- Objaśnienie zależności i plan przeliczeń dla operatora ---
/**
 * Zwraca wszystkie łańcuchy zależności od wskazanego store'a do korzeni, każdy jako listę
 * identyfikatorów od store'a do korzenia. Store bez zależności daje jeden łańcuch z samym sobą.
 * Nieznany store zgłasza UnknownStore.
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
 * Wyznacza store'y do przeliczenia po zmianie wskazanych: domknięcie przechodnie po dependents,
 * uporządkowane topologicznie. Same zmienione store'y nie są częścią planu. Nieznany store
 * zgłasza UnknownStore; pusta lista zmian daje pusty plan.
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
