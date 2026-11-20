// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy składania promptu systemowego: sekcje, granica części stabilnej i dynamicznej, skrót i unieważnianie.

import { expect, test } from "bun:test";
import { systemClock } from "../../src/shared/index.ts";
import { VirtualClock } from "../../src/core/clock.ts";
import { AppendOnlyJournal } from "../../src/core/journal.ts";
import { EventBus } from "../../src/core/event-bus.ts";
import { SessionKernel } from "../../src/core/session-kernel.ts";
import { resolveCoreConfig } from "../../src/core/keys.ts";
import { SYSTEM_PROMPT_DYNAMIC_BOUNDARY, assemble, promptAssemblyStore, sha256 } from "../../src/core/prompt-assembly.ts";
import type { PromptAssemblyState, PromptAssemblyView } from "../../src/core/prompt-assembly.ts";

const ID = "prompt-assembly";

function kernel(): SessionKernel {
  const k = new SessionKernel("session-pa", new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100), resolveCoreConfig({}));
  k.register(promptAssemblyStore);
  return k;
}

const state = (k: SessionKernel): PromptAssemblyState => k.state<PromptAssemblyState>(ID);

test("sections are recorded in order, replaced in place and forgotten individually or all at once", () => {
  const k = kernel();
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "identity", section: { text: "A", tokens: 10, segment: "T0", stable: true } }, actor: "system" });
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "project", section: { text: "B", tokens: 20, segment: "T1", stable: true } }, actor: "system" });
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "identity", section: { text: "A2", tokens: 11, segment: "T0", stable: true } }, actor: "system" });
  expect(state(k).order).toEqual(["identity", "project"]);
  expect(state(k).sections.identity?.text).toBe("A2");
  expect(k.dispatch(ID, { type: "prompt.forgetSection", payload: { name: "nope" }, actor: "system" }).ok).toBe(false);
  k.dispatch(ID, { type: "prompt.forgetSection", payload: { name: "identity" }, actor: "system" });
  expect(state(k).order).toEqual(["project"]);
  k.dispatch(ID, { type: "prompt.forgetAll", payload: null, actor: "system" });
  expect(state(k).order).toEqual([]);
  expect(Object.keys(state(k).sections)).toEqual([]);
});

test("invalid sections are rejected: empty name, negative tokens, unknown segment", () => {
  const k = kernel();
  expect(k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "", section: { text: "x", tokens: 1, segment: "T0", stable: true } }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "a", section: { text: "x", tokens: -1, segment: "T0", stable: true } }, actor: "system" }).ok).toBe(false);
  expect(k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "a", section: { text: "x", tokens: 1, segment: "T9" as never, stable: true } }, actor: "system" }).ok).toBe(false);
});

test("assembly separates stable sections from dynamic ones behind the boundary marker", () => {
  const k = kernel();
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "tools", section: { text: "TOOLS", tokens: 100, segment: "T0", stable: true } }, actor: "system" });
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "clock", section: { text: "NOW", tokens: 5, segment: "T2", stable: false } }, actor: "system" });
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "memory", section: { text: "MEM", tokens: 30, segment: "T1", stable: true } }, actor: "system" });
  const assembled = assemble(state(k));
  expect(assembled.stablePart).toBe("TOOLS\n\nMEM");
  expect(assembled.dynamicPart).toBe(`${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\nNOW`);
  expect(assembled.tokensBySegment).toEqual({ T0: 100, T1: 30, T2: 5 });
  expect(assembled.stableHash).toBe(sha256("TOOLS\n\nMEM"));
});

test("the stable hash is identical for identical stable content and changes when stable content changes", () => {
  const first = kernel();
  const second = kernel();
  for (const k of [first, second]) {
    k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "a", section: { text: "same", tokens: 1, segment: "T0", stable: true } }, actor: "system" });
    k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "d", section: { text: "dynamic", tokens: 1, segment: "T2", stable: false } }, actor: "system" });
  }
  expect(assemble(state(first)).stableHash).toBe(assemble(state(second)).stableHash);
  second.dispatch(ID, { type: "prompt.recordSection", payload: { name: "d", section: { text: "other dynamic", tokens: 1, segment: "T2", stable: false } }, actor: "system" });
  expect(assemble(state(first)).stableHash).toBe(assemble(state(second)).stableHash);
  second.dispatch(ID, { type: "prompt.recordSection", payload: { name: "a", section: { text: "changed", tokens: 1, segment: "T0", stable: true } }, actor: "system" });
  expect(assemble(state(first)).stableHash).not.toBe(assemble(state(second)).stableHash);
});

test("an empty state assembles to empty parts without a boundary marker", () => {
  const assembled = assemble(promptAssemblyStore.init(resolveCoreConfig({})));
  expect(assembled.stablePart).toBe("");
  expect(assembled.dynamicPart).toBe("");
  expect(assembled.tokensBySegment).toEqual({ T0: 0, T1: 0, T2: 0 });
});

test("invalidation increments the epoch, records any reason and defaults to other, and forgetting all with a reason also invalidates", () => {
  const k = kernel();
  k.dispatch(ID, { type: "prompt.invalidate", payload: { reason: "compaction" }, actor: "system" });
  k.dispatch(ID, { type: "prompt.invalidate", payload: { reason: "tools" }, actor: "system" });
  const view = k.view<PromptAssemblyView>(ID);
  expect(view.epoch).toBe(2);
  expect(view.lastInvalidationReason).toBe("tools");
  k.dispatch(ID, { type: "prompt.invalidate", payload: {}, actor: "system" });
  expect(k.view<PromptAssemblyView>(ID).lastInvalidationReason).toBe("other");
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "identity", section: { text: "A", tokens: 10, segment: "T0", stable: true } }, actor: "system" });
  expect(k.view<PromptAssemblyView>(ID).sections.map((section) => section.name)).toEqual(["identity"]);
  k.dispatch(ID, { type: "prompt.forgetAll", payload: { reason: "weather" }, actor: "system" });
  expect(k.view<PromptAssemblyView>(ID).epoch).toBe(4);
  expect(k.view<PromptAssemblyView>(ID).lastInvalidationReason).toBe("weather");
  expect(k.view<PromptAssemblyView>(ID).sections).toEqual([]);
  k.dispatch(ID, { type: "prompt.recordSection", payload: { name: "identity", section: { text: "A", tokens: 10, segment: "T0", stable: true } }, actor: "system" });
  k.dispatch(ID, { type: "prompt.forgetAll", payload: null, actor: "system" });
  expect(k.view<PromptAssemblyView>(ID).epoch).toBe(4);
  expect(k.view<PromptAssemblyView>(ID).sections).toEqual([]);
  expect(promptAssemblyStore.restore(promptAssemblyStore.snapshot(state(k)))).toEqual(state(k));
  expect(promptAssemblyStore.invariants(state(k)).ok).toBe(true);
});
