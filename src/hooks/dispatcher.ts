// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dyspozytora hooków. Odpowiada za uruchomienie łańcucha handlerów z budżetem czasu,
// przeniesienie zmienionego wejścia do kolejnego handlera oraz złożenie decyzji allow, ask lub deny.

import type { Clock } from "../shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { DispatchResult, HookAction, HookContext, HookHandler } from "./types.ts";

// --- Limit czasu pojedynczego handlera ---
const TIMEOUT = Symbol("timeout");

function withTimeout<T>(work: Promise<T>, ms: number, clock: Clock): Promise<T | typeof TIMEOUT> {
  return new Promise((resolve) => {
    let settled = false;
    const cancel = clock.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(TIMEOUT);
    }, ms);
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        cancel();
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        cancel();
        resolve(TIMEOUT);
      },
    );
  });
}

// --- Złożenie wyniku i przebieg łańcucha handlerów ---
function makeResult(action: HookAction, input: unknown, views: ViewModel[], reason?: string): DispatchResult {
  return reason === undefined ? { action, input, views } : { action, input, views, reason };
}

async function dispatch(handlers: HookHandler[], payload: unknown, context: HookContext): Promise<DispatchResult> {
  let input = payload;
  const views: ViewModel[] = [];
  for (const handler of handlers) {
    const work = Promise.resolve(handler.run(input, context));
    const outcome = await withTimeout(work, handler.budgetMs, context.clock);
    if (outcome === TIMEOUT) {
      if (context.hardKillOnBudget)
        return makeResult("deny", input, views, `hook ${handler.name} exceeded its ${handler.budgetMs}ms budget`);
      continue;
    }
    if (!outcome) continue;
    if (outcome.view !== undefined) views.push(outcome.view);
    if (outcome.mutatedInput !== undefined) input = outcome.mutatedInput;
    if (outcome.action === "deny") return makeResult("deny", input, views, outcome.reason);
    if (outcome.action === "ask") return makeResult("ask", input, views, outcome.reason);
  }
  return makeResult("allow", input, views);
}

export { dispatch };
