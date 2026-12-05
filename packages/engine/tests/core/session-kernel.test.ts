// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/session-kernel.test.ts
// Responsibility:   Testy jądra sesji: komendy, niezmienniki, kolejność zależności, odtwarzanie, migawki i rozgałęzianie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok, systemClock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { SessionKernel, orderByDependencies } from "@danaco-code-cli/engine/core/session-kernel.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { HEALTH_OK, INVARIANTS_OK, violations } from "@danaco-code-cli/engine/core/store.ts";
import type { StateStore, StoreCommand, StoreEvent, ViewModel } from "@danaco-code-cli/engine/core/store.ts";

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

test("a kernel snapshot is barrier-consistent, deduplicates unchanged stores and chains to the previous image", () => {
  const { ContentStore } = require("@danaco-code-cli/engine/core/content-store.ts") as typeof import("@danaco-code-cli/engine/core/content-store.ts");
  const k = kernel();
  k.register(counterStore("a"));
  k.register(counterStore("b"));
  k.dispatch("a", { type: "add", payload: 2, actor: "operator" });
  const store = new ContentStore("sha256");
  const first = k.snapshot(store);
  expect(first.seq).toBe(1);
  expect(first.sessionId).toBe("session-k");
  expect(first.parentImageHash).toBeNull();
  expect(Object.keys(first.stores)).toEqual(["a", "b"]);
  k.dispatch("b", { type: "add", payload: 1, actor: "operator" });
  const second = k.snapshot(store);
  expect(second.parentImageHash).toBe(first.imageHash);
  expect(second.stores.a?.blobHash).toBe(first.stores.a?.blobHash);
  expect(second.stores.b?.blobHash).not.toBe(first.stores.b?.blobHash);
  expect(store.size).toBe(3);
  expect(k.imageHistory()).toEqual([first.imageHash, second.imageHash]);
  const explicit = k.snapshot(store, { parentImageHash: null });
  expect(explicit.parentImageHash).toBeNull();
});

test("restoring an image replaces store states, raises lastSeq and rejects schema mismatches without a migration", () => {
  const { ContentStore } = require("@danaco-code-cli/engine/core/content-store.ts") as typeof import("@danaco-code-cli/engine/core/content-store.ts");
  const { RestoreMismatch } = require("@danaco-code-cli/engine/core/errors.ts") as typeof import("@danaco-code-cli/engine/core/errors.ts");
  const source = kernel();
  source.register(counterStore("a"));
  source.dispatch("a", { type: "add", payload: 7, actor: "operator" });
  const store = new ContentStore("sha256");
  const image = source.snapshot(store);
  const target = kernel();
  target.register(counterStore("a"));
  target.restore(image, store);
  expect(target.state<CounterState>("a").count).toBe(7);
  expect(target.lastSeq).toBe(1);
  expect(target.imageHistory()).toEqual([image.imageHash]);
  const partial = kernel();
  partial.register(counterStore("a"));
  partial.register(counterStore("b"));
  expect(() => partial.restore(image, store)).toThrow(RestoreMismatch);
  const upgraded = kernel();
  upgraded.register({ ...counterStore("a"), schemaVersion: 2 });
  expect(() => upgraded.restore(image, store)).toThrow(RestoreMismatch);
  upgraded.restore(image, store, { migrations: { a: (blob) => ({ schemaVersion: 2, data: { count: (blob.data as CounterState).count * 10 } }) } });
  expect(upgraded.state<CounterState>("a").count).toBe(70);
  expect(() => upgraded.restore(image, store, { migrations: { a: (blob) => blob } })).toThrow(RestoreMismatch);
});

test("a fork shares the parent's blobs, starts with identical views and diverges on its own events", () => {
  const { ContentStore } = require("@danaco-code-cli/engine/core/content-store.ts") as typeof import("@danaco-code-cli/engine/core/content-store.ts");
  const parent = kernel();
  parent.register(counterStore("a"));
  parent.dispatch("a", { type: "add", payload: 3, actor: "operator" });
  const store = new ContentStore("sha256");
  const childBus = new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100);
  const { kernel: child, image } = parent.fork("session-fork", childBus, store);
  expect(child.sessionId).toBe("session-fork");
  expect(image.sessionId).toBe("session-fork");
  expect(image.parentImageHash).toBe(parent.imageHistory().at(-1) ?? "");
  expect(child.view<CounterView>("a").count).toBe(parent.view<CounterView>("a").count);
  expect(child.imageHistory()).toEqual([image.imageHash]);
  expect(image.seq).toBe(0);
  expect(child.lastSeq).toBe(0);
  expect(store.size).toBe(1);
  child.dispatch("a", { type: "add", payload: 4, actor: "model" });
  expect(child.bus.journal.replay().map((event) => event.seq)).toEqual([1]);
  expect(child.state<CounterState>("a").count).toBe(7);
  expect(parent.state<CounterState>("a").count).toBe(3);
  parent.dispatch("a", { type: "add", payload: 1, actor: "model" });
  expect(parent.state<CounterState>("a").count).toBe(4);
  expect(child.state<CounterState>("a").count).toBe(7);
});

test("a fork rewrites the parent's blobs before the child restores them and leaves the parent unchanged", () => {
  const { ContentStore } = require("@danaco-code-cli/engine/core/content-store.ts") as typeof import("@danaco-code-cli/engine/core/content-store.ts");
  const parent = kernel();
  parent.register(counterStore("a"));
  parent.dispatch("a", { type: "add", payload: 3, actor: "operator" });
  const store = new ContentStore("sha256");
  const childBus = new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100);
  const { kernel: child } = parent.fork("session-fork", childBus, store, { rewrite: (blobs) => ({ ...blobs, a: { schemaVersion: 1, data: { count: 40 } } }) });
  expect(child.state<CounterState>("a").count).toBe(40);
  expect(parent.state<CounterState>("a").count).toBe(3);
  expect(store.size).toBe(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
