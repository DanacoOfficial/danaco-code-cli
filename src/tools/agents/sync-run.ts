// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Subagent synchroniczny: uruchamia agenta przez launcher i czeka na jego wynik w jednym wywołaniu,
// z łącznym sygnałem anulowania i limitem czasu (tryb run_in_background=false).

import { toError } from "../../shared/index.ts";
import { emptyAccounting } from "./accounting.ts";
import { forkChildKind } from "./fork.ts";
import type { AgentSpec } from "../../agents/types.ts";
import type { AgentChildKind, AgentCompletion, AgentLauncher, AgentToolInput } from "../../agents/shared-types.ts";

interface CombinedSignal {
  signal: AbortSignal;
  dispose(): void;
}

function combinedSignal(outer: AbortSignal, timeoutMs: number): CombinedSignal {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort(outer.reason);
  if (outer.aborted) controller.abort(outer.reason);
  else outer.addEventListener("abort", onAbort, { once: true });
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(new Error("sync-timeout")), timeoutMs) : undefined;
  return {
    signal: controller.signal,
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      outer.removeEventListener("abort", onAbort);
    },
  };
}

function stoppedCompletion(childKind: AgentChildKind, message: string): AgentCompletion {
  return { status: "stopped", childKind, text: message, accounting: emptyAccounting(), canContinueAgent: false, error: message };
}

/** Limit czasu lub anulowanie daje wynik stopped; wyjątek launchera sprowadza się do failed. */
async function runSynchronous(launcher: AgentLauncher, spec: AgentSpec, input: AgentToolInput, outer: AbortSignal, maxWaitS: number): Promise<AgentCompletion> {
  const childKind = forkChildKind(spec.launchMode === "fork");
  const combined = combinedSignal(outer, Math.max(0, maxWaitS) * 1000);
  try {
    return await launcher.runSynchronous(spec, input, combined.signal);
  } catch (failure) {
    if (combined.signal.aborted) return stoppedCompletion(childKind, "Synchronous agent was cancelled or timed out.");
    const message = toError(failure).message;
    return { status: "failed", childKind, text: message, accounting: emptyAccounting(), canContinueAgent: false, error: message };
  } finally {
    combined.dispose();
  }
}

export { combinedSignal, runSynchronous, stoppedCompletion };
export type { CombinedSignal };
