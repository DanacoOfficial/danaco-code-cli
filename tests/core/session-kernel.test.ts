// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { ok, systemClock } from "../../src/shared/index.ts";
import { VirtualClock } from "../../src/core/clock.ts";
import { AppendOnlyJournal } from "../../src/core/journal.ts";
import { EventBus } from "../../src/core/event-bus.ts";
import { SessionKernel, orderByDependencies } from "../../src/core/session-kernel.ts";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import { HEALTH_OK, INVARIANTS_OK, violations } from "../../src/core/store.ts";
import type { StateStore, StoreCommand, StoreEvent, ViewModel } from "../../src/core/store.ts";

interface CounterState { count: number }
interface CounterView extends ViewModel { kind: "counter"; count: number }

function counterStore(id: string, dependsOn?: string[]): StateStore<CounterState, StoreEvent<number>, StoreCommand<number>, CounterView> {
  return {
    id,
    schemaVersion: 1,
    ...(dependsOn && { dependsOn }),
    init: () => ({ count: 0 }),
    reduce: (state, event) => (event.type === id + ".added" ? { count: state.count + (event.payload as number) } : state),
    apply: (_state, command) => ok([{ type: id + ".added", payload: command.payload }]),
    selectView: (state, _config, seq) => ({ kind: "counter", title: id, updatedSeq: seq, count: state.count }),
    snapshot: (state) => ({ schemaVersion: 1, data: state }),
    restore: (blob) => blob.data as CounterState,
    invariants: (state) => (state.count < 0 ? violations(["count below zero"]) : INVARIANTS_OK),
    healthProbe: () => HEALTH_OK,
  };
}

function kernel(): SessionKernel {
  const bus = new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100);
  return new SessionKernel("session-k", bus, resolveCoreConfig({}));
}

test("dispatch publishes store events, reduces state and exposes a view", () => {
  const k = kernel();
  k.register(counterStore("a"));
  const result = k.dispatch("a", { type: "add", payload: 5, actor: "operator" });
  expect(result.ok).toBe(true);
  expect(k.state<CounterState>("a").count).toBe(5);
  expect(k.view<CounterView>("a").count).toBe(5);
  expect(k.lastSeq).toBe(1);
  expect(k.bus.journal.at(1)?.actor).toBe("operator");
});

test("invariant violations surface as an error result", () => {
  const k = kernel();
  k.register(counterStore("a"));
  const result = k.dispatch("a", { type: "add", payload: -1, actor: "model" });
  expect(result.ok).toBe(false);
  expect(k.invariants().ok).toBe(false);
});

test("unknown stores and duplicate registration are rejected", () => {
  const k = kernel();
  k.register(counterStore("a"));
  expect(k.dispatch("zzz", { type: "add", payload: 1, actor: "system" }).ok).toBe(false);
  expect(() => k.register(counterStore("a"))).toThrow();
  expect(() => k.state("zzz")).toThrow();
});

test("stores are ordered by dependencies and cycles are rejected", () => {
  const a = counterStore("a", ["b"]);
  const b = counterStore("b");
  expect(orderByDependencies([a, b]).map((store) => store.id)).toEqual(["b", "a"]);
  expect(() => orderByDependencies([counterStore("x", ["y"]), counterStore("y", ["x"])])).toThrow();
  expect(() => orderByDependencies([counterStore("x", ["nope"])])).toThrow();
});

test("replaying journal events rebuilds the same state in a fresh kernel", () => {
  const first = kernel();
  first.register(counterStore("a"));
  first.dispatch("a", { type: "add", payload: 2, actor: "operator" });
  first.dispatch("a", { type: "add", payload: 3, actor: "operator" });
  const second = kernel();
  second.register(counterStore("a"));
  second.replay(first.bus.journal.replay());
  expect(second.state<CounterState>("a").count).toBe(5);
  expect(second.lastSeq).toBe(2);
  expect(Object.keys(second.views())).toEqual(["a"]);
  expect(second.health().level).toBe("ok");
});
