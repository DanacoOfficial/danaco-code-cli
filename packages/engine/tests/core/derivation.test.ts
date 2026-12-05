// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/derivation.test.ts
// Responsibility:   Testy grafu derywacji: kolejność topologiczna, cykle, przeliczanie pochodnych i plan zmian.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok } from "@danaco-code-cli/shared/index.ts";
import { CYCLE_CODE, buildDerivationGraph, derivationPlan, explainDerivation, runDerivations } from "@danaco-code-cli/engine/core/derivation.ts";
import type { GraphStore } from "@danaco-code-cli/engine/core/derivation.ts";
import { HEALTH_OK, INVARIANTS_OK } from "@danaco-code-cli/engine/core/store.ts";
import type { DerivedInputs } from "@danaco-code-cli/engine/core/store.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";

interface Counter { value: number }

const event: EnvelopedEvent = { seq: 1, logicalTs: 1, wallTs: 1000, sessionId: "s", type: "tick", payload: null };

function store(id: string, dependsOn?: string[], derive?: (state: Counter, inputs: DerivedInputs) => Counter): GraphStore {
  return {
    id,
    schemaVersion: 1,
    ...(dependsOn && { dependsOn }),
    init: () => ({ value: 0 }),
    reduce: (state) => state,
    apply: () => ok([]),
    ...(derive && { derive: derive as (state: unknown, inputs: DerivedInputs) => unknown }),
    selectView: (_state, _config, seq) => ({ kind: "counter", title: id, updatedSeq: seq }),
    snapshot: (state) => ({ schemaVersion: 1, data: state }),
    restore: (blob) => blob.data,
    invariants: () => INVARIANTS_OK,
    healthProbe: () => HEALTH_OK,
  };
}

function sumOf(inputs: DerivedInputs, ids: string[]): number {
  let sum = 0;
  for (const id of ids) sum += (inputs.states.get(id) as Counter).value;
  return sum;
}

test("an empty set of stores yields an empty graph and an empty derivation pass", () => {
  const graph = buildDerivationGraph([]);
  expect(graph.order).toEqual([]);
  const result = runDerivations(graph, [], new Map(), event);
  expect(result.touched).toEqual([]);
  expect(result.passes).toBe(0);
  expect(derivationPlan(graph, [])).toEqual([]);
});

test("stores are ordered topologically with registration order preserved among equal ranks", () => {
  const graph = buildDerivationGraph([store("c", ["b"]), store("a"), store("b", ["a"]), store("x"), store("y", ["x"])]);
  expect(graph.order).toEqual(["a", "x", "b", "y", "c"]);
  expect(graph.ranks.get("c")).toBe(2);
  expect(graph.dependents.get("a")).toEqual(["b"]);
  expect(graph.dependents.get("c")).toEqual([]);
});

test("a dependency cycle is reported with its path and a missing dependency names the unknown store", () => {
  expect(() => buildDerivationGraph([store("a", ["b"]), store("b", ["c"]), store("c", ["a"])])).toThrow(/a -> b -> c -> a/);
  let code: string | undefined;
  try {
    buildDerivationGraph([store("a", ["a"])]);
  } catch (failure) {
    code = (failure as { code: string }).code;
  }
  expect(code).toBe(CYCLE_CODE);
  expect(() => buildDerivationGraph([store("a", ["ghost"])])).toThrow(/ghost/);
});

test("a store without dependencies that defines derive runs exactly once per pass", () => {
  let calls = 0;
  const root = store("root", undefined, (state) => {
    calls++;
    return { value: state.value + 1 };
  });
  const graph = buildDerivationGraph([root]);
  const states = new Map<string, unknown>([["root", { value: 0 }]]);
  const first = runDerivations(graph, [root], states, event);
  expect(calls).toBe(1);
  expect(first.passes).toBe(1);
  expect(first.touched).toEqual(["root"]);
  expect((first.states.get("root") as Counter).value).toBe(1);
  expect((states.get("root") as Counter).value).toBe(0);
});

test("a chain recomputes the dependent only after its dependency changed within the same pass", () => {
  const order: string[] = [];
  const a = store("a", undefined, (state) => {
    order.push("a");
    return { value: state.value + 10 };
  });
  const b = store("b", ["a"], (_state, inputs) => {
    order.push("b");
    return { value: sumOf(inputs, ["a"]) * 2 };
  });
  const c = store("c", ["b"], (_state, inputs) => {
    order.push("c");
    return { value: sumOf(inputs, ["b"]) + 1 };
  });
  const stores = [c, b, a];
  const graph = buildDerivationGraph(stores);
  const states = new Map<string, unknown>([["a", { value: 0 }], ["b", { value: 0 }], ["c", { value: 0 }]]);
  const result = runDerivations(graph, stores, states, event);
  expect(order).toEqual(["a", "b", "c"]);
  expect((result.states.get("b") as Counter).value).toBe(20);
  expect((result.states.get("c") as Counter).value).toBe(21);
  expect(result.touched).toEqual(["a", "b", "c"]);
  expect(result.passes).toBe(3);
});

test("a derive that returns the same state object stops propagation and stores without derive are skipped", () => {
  let downstreamCalls = 0;
  const a = store("a", undefined, (state) => state);
  const b = store("b", ["a"], (state) => {
    downstreamCalls++;
    return { value: state.value + 1 };
  });
  const plain = store("plain", ["a"]);
  const stores = [a, b, plain];
  const graph = buildDerivationGraph(stores);
  const states = new Map<string, unknown>([["a", { value: 5 }], ["b", { value: 0 }], ["plain", { value: 0 }]]);
  const result = runDerivations(graph, stores, states, event);
  expect(downstreamCalls).toBe(0);
  expect(result.touched).toEqual([]);
  expect(result.passes).toBe(1);
  expect(result.states.get("a")).toBe(states.get("a"));
});

test("two independent chains keep registration order and plan only the affected dependents", () => {
  const stores = [store("a"), store("x"), store("b", ["a"]), store("y", ["x"]), store("c", ["b", "x"])];
  const graph = buildDerivationGraph(stores);
  expect(derivationPlan(graph, ["a"])).toEqual(["b", "c"]);
  expect(derivationPlan(graph, ["x"])).toEqual(["y", "c"]);
  expect(derivationPlan(graph, ["c"])).toEqual([]);
  expect(derivationPlan(graph, ["a", "x"])).toEqual(["b", "y", "c"]);
  expect(() => derivationPlan(graph, ["ghost"])).toThrow(/ghost/);
});

test("explaining a store lists every dependency chain down to the roots", () => {
  const stores = [store("a"), store("x"), store("b", ["a"]), store("c", ["b", "x"])];
  const graph = buildDerivationGraph(stores);
  expect(explainDerivation(graph, stores, "c")).toEqual([["c", "b", "a"], ["c", "x"]]);
  expect(explainDerivation(graph, stores, "a")).toEqual([["a"]]);
  expect(() => explainDerivation(graph, stores, "ghost")).toThrow(/ghost/);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
