// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: dyspozytor łańcucha hooków (sektor hooków Danaco Code).
// Odpowiedzialność: moduł uruchamia łańcuch handlerów hooka z osobnym limitem czasu na handler,
//   zbiera widoki, teksty kontekstu modelu i komunikaty operatora oraz składa końcowe
//   rozstrzygnięcie łańcucha. Przekroczenie limitu czasu przy twardym limicie kończy odmową, a błąd
//   handlera lub przekroczenie limitu bez twardego limitu pomija dany handler.
// Zależności: zegar systemowy, model widoku oraz kontrakty warstwy hooków (wynik łańcucha,
//   działanie, kontekst wykonania, rozstrzygnięcie handlera oraz handler).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Clock } from "../shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { DispatchResult, HookAction, HookContext, HookDecision, HookHandler } from "./types.ts";

// Znaczniki wyniku handlera: przekroczony limit czasu albo błąd.
const TIMEOUT = Symbol("timeout");
const FAILURE = Symbol("failure");

// Obietnica z limitem czasu: TIMEOUT przy przekroczeniu, FAILURE przy odrzuceniu, inaczej wynik.
function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  clock: Clock,
): Promise<T | typeof TIMEOUT | typeof FAILURE> {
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
        resolve(FAILURE);
      },
    );
  });
}

// Zebrane wyniki łańcucha: widoki, konteksty, komunikaty i znacznik jawnej decyzji.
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

// Przebiega łańcuch handlerów; przekroczenie limitu czasu przy twardym limicie kończy odmową, a błąd
// handlera (także zgłoszony synchronicznie) lub przekroczenie limitu bez twardego limitu pomija handler.
async function dispatch(
  handlers: HookHandler[],
  payload: unknown,
  context: HookContext,
): Promise<DispatchResult> {
  let input = payload;
  const collected: Collected = { views: [], contexts: [], notices: [], explicit: false };
  for (const handler of handlers) {
    const work = new Promise<HookDecision | void>((resolve) => {
      resolve(handler.run(input, context));
    });
    const outcome = await withTimeout(work, handler.budgetMs, context.clock);
    if (outcome === TIMEOUT) {
      if (context.hardKillOnBudget) {
        return makeResult("deny", input, collected, `hook ${handler.name} exceeded its ${handler.budgetMs} ms budget`);
      }
      collected.notices.push(`hook ${handler.name} skipped: exceeded its ${handler.budgetMs} ms budget`);
      continue;
    }
    if (outcome === FAILURE) {
      collected.notices.push(`hook ${handler.name} pominięty: błąd wykonania`);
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
