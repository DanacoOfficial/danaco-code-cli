// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dyspozytor hooków uruchamia łańcuch handlerów z limitem czasu, przekazuje zmienione wejście do
// kolejnego handlera i składa rozstrzygnięcie.

import type { Clock } from "../shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { DispatchResult, HookAction, HookContext, HookHandler } from "./types.ts";

/** Znacznik zwracany, gdy handler nie zdążył w swoim limicie czasu. */
const TIMEOUT = Symbol("timeout");

/**
 * Uruchamia obietnicę z limitem czasu na podanym zegarze. Zwraca znacznik przy przekroczeniu
 * limitu albo gdy obietnica odrzuci; w przeciwnym razie zwraca jej wynik i anuluje odliczanie.
 */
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

/** Zebrane dotąd wyniki łańcucha: widoki, konteksty, komunikaty i znacznik jawnej decyzji. */
interface Collected {
  views: ViewModel[];
  contexts: string[];
  notices: string[];
  explicit: boolean;
  variables?: Record<string, string | null>;
  title?: string;
}

function makeResult(
  action: HookAction,
  input: unknown,
  collected: Collected,
  reason?: string,
): DispatchResult {
  const base = { action, input, ...collected };
  return reason === undefined ? base : { ...base, reason };
}

/**
 * Przebiega łańcuch handlerów z limitami czasu, przenosi zmienione wejście do kolejnego i zbiera
 * widoki. Odmowa albo pytanie przerywa łańcuch; przekroczony limit pomija handler, a przy twardym
 * limicie kończy odmową.
 */
async function dispatch(
  handlers: HookHandler[],
  payload: unknown,
  context: HookContext,
): Promise<DispatchResult> {
  let input = payload;
  const collected: Collected = { views: [], contexts: [], notices: [], explicit: false };
  for (const handler of handlers) {
    const work = Promise.resolve(handler.run(input, context));
    const outcome = await withTimeout(work, handler.budgetMs, context.clock);
    if (outcome === TIMEOUT) {
      if (context.hardKillOnBudget) {
        const message = `hook ${handler.name} exceeded its ${handler.budgetMs} ms budget`;
        return makeResult("deny", input, collected, message);
      }
      continue;
    }
    if (!outcome) continue;
    if (outcome.view !== undefined) collected.views.push(outcome.view);
    if (outcome.context !== undefined) collected.contexts.push(outcome.context);
    if (outcome.notice !== undefined) collected.notices.push(outcome.notice);
    if (outcome.variables !== undefined) collected.variables = { ...collected.variables, ...outcome.variables };
    if (outcome.title !== undefined) collected.title = outcome.title;
    if (outcome.mutatedInput !== undefined) input = outcome.mutatedInput;
    if (outcome.action !== undefined && outcome.action !== "passthrough") collected.explicit = true;
    if (outcome.action === "deny") return makeResult("deny", input, collected, outcome.reason);
    if (outcome.action === "ask") return makeResult("ask", input, collected, outcome.reason);
  }
  return makeResult("allow", input, collected);
}

export { dispatch };
