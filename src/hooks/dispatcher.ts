// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dyspozytora hooków. Odpowiada za uruchomienie łańcucha handlerów z limitem czasu,
// przeniesienie zmienionego wejścia do kolejnego handlera oraz złożenie rozstrzygnięcia.

import type { Clock } from "../shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { DispatchResult, HookAction, HookContext, HookHandler } from "./types.ts";

// --- Limit czasu pojedynczego handlera ---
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

// --- Złożenie wyniku i przebieg łańcucha handlerów ---
/** Składa wynik przebiegu, nie ustawiając powodu na wartość niezdefiniowaną. */
function makeResult(
  action: HookAction,
  input: unknown,
  views: ViewModel[],
  reason?: string,
): DispatchResult {
  return reason === undefined ? { action, input, views } : { action, input, views, reason };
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
  const views: ViewModel[] = [];
  for (const handler of handlers) {
    const work = Promise.resolve(handler.run(input, context));
    const outcome = await withTimeout(work, handler.budgetMs, context.clock);
    if (outcome === TIMEOUT) {
      if (context.hardKillOnBudget) {
        const message = `hook  exceeded its ms budget`;
        return makeResult("deny", input, views, message);
      }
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
