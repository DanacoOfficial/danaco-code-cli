// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/sync-run.test.ts
// Responsibility:   Testy subagenta synchronicznego: łączenie sygnału z limitem czasu, wynik przerwania oraz mapowanie powodzenia, wyjątku i limitu czasu launchera na wynik AgentCompletion.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { combinedSignal, runSynchronous, stoppedCompletion } from "@danaco-code-cli/engine/tools/agents/sync-run.ts";
import { emptyAccounting } from "@danaco-code-cli/engine/tools/agents/accounting.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";
import type { AgentCompletion, AgentLauncher, AgentToolInput } from "@danaco-code-cli/engine/agents/shared-types.ts";

const SPEC: AgentSpec = { role: "general-purpose", modelCode: "inherit", launchMode: "nested", isolation: "process", prompt: "Work." };
const INPUT: AgentToolInput = { prompt: "Work.", runMode: "sync", fork: false, isolation: "stdio", cwd: "/tmp" };

function abortLauncher(): AgentLauncher {
  return {
    launchBackground: async () => ({ agentId: "x", number: 1 }),
    runSynchronous: (_spec, _input, signal) => new Promise<AgentCompletion>((_resolve, reject) => {
      if (signal.aborted) reject(new Error("aborted"));
      else signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  };
}

test("combined signal reflects an already aborted outer signal", () => {
  const combined = combinedSignal(AbortSignal.abort(new Error("x")), 0);
  expect(combined.signal.aborted).toBe(true);
  combined.dispose();
});

test("combined signal propagates a later outer abort", () => {
  const controller = new AbortController();
  const combined = combinedSignal(controller.signal, 0);
  expect(combined.signal.aborted).toBe(false);
  controller.abort();
  expect(combined.signal.aborted).toBe(true);
  combined.dispose();
});

test("combined signal fires on timeout", async () => {
  const combined = combinedSignal(new AbortController().signal, 5);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(combined.signal.aborted).toBe(true);
  combined.dispose();
});

test("stopped completion carries empty accounting", () => {
  const completion = stoppedCompletion("fork", "halted");
  expect(completion.status).toBe("stopped");
  expect(completion.childKind).toBe("fork");
  expect(completion.accounting).toEqual(emptyAccounting());
});

test("a successful launcher result passes through", async () => {
  const completion: AgentCompletion = { status: "completed", childKind: "agent", text: "done", accounting: emptyAccounting(), canContinueAgent: true };
  const launcher: AgentLauncher = { launchBackground: async () => ({ agentId: "x", number: 1 }), runSynchronous: async () => completion };
  expect(await runSynchronous(launcher, SPEC, INPUT, new AbortController().signal, 0)).toEqual(completion);
});

test("a thrown launcher error becomes a failed completion", async () => {
  const launcher: AgentLauncher = {
    launchBackground: async () => ({ agentId: "x", number: 1 }),
    runSynchronous: async () => { throw new Error("boom"); },
  };
  const completion = await runSynchronous(launcher, SPEC, INPUT, new AbortController().signal, 0);
  expect(completion.status).toBe("failed");
  expect(completion.error).toBe("boom");
});

test("a timeout becomes a stopped completion", async () => {
  const completion = await runSynchronous(abortLauncher(), SPEC, INPUT, new AbortController().signal, 0.01);
  expect(completion.status).toBe("stopped");
});

test("an outer abort becomes a stopped completion", async () => {
  const controller = new AbortController();
  const pending = runSynchronous(abortLauncher(), SPEC, INPUT, controller.signal, 0);
  controller.abort();
  const completion = await pending;
  expect(completion.status).toBe("stopped");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
