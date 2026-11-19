// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Graf derywacji magazynów stanu sesji: kolejność topologiczna według zależności, wykrywanie cykli,
// przeliczanie magazynów pochodnych po zmianie zależności oraz wyjaśnianie łańcuchów zależności.

import type { EnvelopedEvent } from "./event.ts";
import type { StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { CoreError, UnknownStore } from "./errors.ts";

type GraphStore = StateStore<unknown, StoreEvent, StoreCommand, ViewModel>;

interface DerivationGraph {
  readonly order: readonly string[];
  readonly dependents: ReadonlyMap<string, readonly string[]>;
  readonly ranks: ReadonlyMap<string, number>;
}

interface DerivationResult {
  readonly states: Map<string, unknown>;
  readonly touched: readonly string[];
  readonly passes: number;
}

const CYCLE_CODE = "ERR_CORE_DERIVATION_CYCLE";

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
