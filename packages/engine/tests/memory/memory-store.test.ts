// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/memory-store.test.ts
// Responsibility:   Testy magazynu pamięci: wpisy, tryby, wyciąg automatyczny, czyszczenie zakresów i limity.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { AppendOnlyJournal, EventBus, SessionKernel, VirtualClock, resolveCoreConfig } from "@danaco-code-cli/engine/core/index.ts";
import { resolveMemoryConfig } from "@danaco-code-cli/engine/memory/keys.ts";
import { createMemoryStore } from "@danaco-code-cli/engine/memory/memory-store.ts";
import type { MemoryState, MemoryView } from "@danaco-code-cli/engine/memory/memory-store.ts";

const ID = "memory";

function kernel(memoryEnv: Record<string, string> = {}, coreEnv: Record<string, string> = {}): SessionKernel {
  const k = new SessionKernel("session-m", new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100), resolveCoreConfig(coreEnv));
  k.register(createMemoryStore(resolveMemoryConfig(memoryEnv)));
  return k;
}

function add(k: SessionKernel, id: string, text = "text", extra: Record<string, unknown> = {}) {
  return k.dispatch(ID, { type: "memory.add", payload: { id, scope: "project", kind: "project", text, tags: [], source: "operator", ...extra }, actor: "operator" });
}

test("entries are added, edited, pinned within the limit, removed and counted in the view", () => {
  const k = kernel({}, { DANACO_CODE_CLI_CONTEXT_PIN_MAX: "1" });
  expect(add(k, "a", "first", { pinned: true }).ok).toBe(true);
  expect(add(k, "a").ok).toBe(false);
  expect(add(k, "", "x").ok).toBe(false);
  expect(add(k, "b", "   ").ok).toBe(false);
  expect(add(k, "b", "second", { pinned: true }).ok).toBe(false);
  expect(add(k, "b", "second", { scope: "user", kind: "feedback" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "memory.pin", payload: { id: "b", pinned: true }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "memory.edit", payload: { id: "b", text: "edited", tags: ["t"] }, actor: "operator" }).ok).toBe(true);
  expect(k.dispatch(ID, { type: "memory.edit", payload: { id: "zzz" }, actor: "operator" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "memory.remove", payload: { id: "a" }, actor: "operator" }).ok).toBe(true);
  const view = k.view<MemoryView>(ID);
  expect(view.total).toBe(1);
  expect(view.pinned).toBe(0);
  expect(view.byScope.user).toBe(1);
  expect(view.byKind.feedback).toBe(1);
  expect(view.entries[0]?.text).toBe("edited");
  expect(view.entries[0]?.updatedSeq).toBeGreaterThan(view.entries[0]?.createdSeq ?? 0);
});

test("switching memory off or pausing it rejects writes while reads and mode changes keep working", () => {
  const k = kernel();
  k.dispatch(ID, { type: "memory.setMode", payload: { mode: "paused" }, actor: "operator" });
  expect(add(k, "a").ok).toBe(false);
  expect(k.health().level).toBe("ok");
  k.dispatch(ID, { type: "memory.setMode", payload: { mode: "off", restored: true }, actor: "system" });
  expect(k.state<MemoryState>(ID).restoredMode).toBe("off");
  expect(k.health().level).toBe("degraded");
  expect(k.dispatch(ID, { type: "memory.setMode", payload: { mode: "sometimes" as never }, actor: "operator" }).ok).toBe(false);
  k.dispatch(ID, { type: "memory.setMode", payload: { mode: "on" }, actor: "operator" });
  expect(add(k, "a").ok).toBe(true);
});

test("automatic extraction adds only new valid entries and is refused when automatic memory is disabled", () => {
  const k = kernel();
  add(k, "known");
  const result = k.dispatch(ID, { type: "memory.autoExtract", payload: { entries: [{ id: "known", scope: "project", kind: "project", text: "dup", tags: [] }, { id: "fresh", scope: "user", kind: "user", text: "new fact", tags: ["x"] }, { id: "bad", scope: "user", kind: "user", text: "", tags: [] }] }, actor: "model" });
  expect(result.ok).toBe(true);
  const state = k.state<MemoryState>(ID);
  expect(state.entries.map((entry) => entry.id)).toEqual(["known", "fresh"]);
  expect(state.entries[1]?.source).toBe("auto");
  expect(state.autoExtractions).toBe(1);
  k.dispatch(ID, { type: "memory.setAuto", payload: { enabled: false }, actor: "operator" });
  expect(k.dispatch(ID, { type: "memory.autoExtract", payload: { entries: [] }, actor: "model" }).ok).toBe(false);
  const off = kernel({ DANACO_CODE_CLI_MEMORY_AUTO_ENABLED: "off" });
  expect(off.state<MemoryState>(ID).mode).toBe("off");
});

test("automatic extraction reports a repeated identifier within one batch only once", () => {
  const config = resolveCoreConfig({});
  const store = createMemoryStore(resolveMemoryConfig({}));
  const entry = { id: "same", scope: "user" as const, kind: "user" as const, text: "fact", tags: [] };
  const result = store.apply(store.init(config), { type: "memory.autoExtract", payload: { entries: [entry, entry] }, actor: "model" }, config);
  expect(result.ok).toBe(true);
  const events = result.ok ? result.value : [];
  expect(events.filter((event) => event.type === "memory.entry.added").length).toBe(1);
  expect(events.find((event) => event.type === "memory.auto.extracted")?.payload).toEqual({ added: 1, written: 1, durationMs: 0 });
});

test("clearing a scope keeps pinned entries and entries from other scopes", () => {
  const k = kernel();
  add(k, "p1", "a", { pinned: true });
  add(k, "p2", "b");
  add(k, "u1", "c", { scope: "user" });
  k.dispatch(ID, { type: "memory.clear", payload: { scope: "project" }, actor: "operator" });
  expect(k.state<MemoryState>(ID).entries.map((entry) => entry.id)).toEqual(["p1", "u1"]);
  k.dispatch(ID, { type: "memory.clear", payload: { scope: "all" }, actor: "operator" });
  expect(k.state<MemoryState>(ID).entries.map((entry) => entry.id)).toEqual(["p1"]);
  const state = k.state<MemoryState>(ID);
  const store = createMemoryStore(resolveMemoryConfig({}));
  expect(store.restore(store.snapshot(state))).toEqual(state);
  expect(store.invariants(state).ok).toBe(true);
});

test("entry length is bounded by the memory configuration", () => {
  const k = kernel({ DANACO_CODE_CLI_MEMORY_ENTRY_MAX_BYTES: "10" });
  expect(add(k, "a", "12345678901").ok).toBe(false);
  expect(add(k, "a", "1234567890").ok).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
