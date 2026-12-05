// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/sync-run.ts
// Responsibility:   moduł uruchamia subagenta przez launcher i oczekuje na jego wynik w ramach jednego wywołania narzędzia, łącząc zewnętrzny sygnał anulowania z limitem czasu oraz sprowadzając anulowanie, przekroczenie limitu czasu i wyjątek launchera do odpowiedniego stanu wyniku agenta.
// Dependencies:     moduł korzysta z funkcji konwersji błędu modułu współdzielonego, z pustego rozliczenia, z rozstrzygnięcia rodzaju dziecka oraz z typów współdzielonych podsystemu agentów.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { toError } from "@danaco-code-cli/shared/index.ts";
import { emptyAccounting } from "./accounting.ts";
import { forkChildKind } from "./fork.ts";
import type { AgentSpec } from "../../agents/types.ts";
import type { AgentChildKind, AgentCompletion, AgentLauncher, AgentToolInput } from "../../agents/shared-types.ts";

/** Połączony sygnał anulowania wraz z funkcją zwalniającą nasłuch anulowania i licznik czasu. */
interface CombinedSignal {
  signal: AbortSignal;
  dispose(): void;
}

/**
 * Łączy zewnętrzny sygnał anulowania z limitem czasu w jeden sygnał, który przechodzi w stan
 * anulowania po anulowaniu sygnału zewnętrznego albo po upływie limitu czasu.
 *
 * @param outer Zewnętrzny sygnał anulowania.
 * @param timeoutMs Limit czasu w milisekundach; wartość niedodatnia wyłącza licznik czasu.
 * @returns Połączony sygnał wraz z funkcją zwalniającą licznik czasu i nasłuch anulowania.
 */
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

/**
 * Tworzy wynik agenta oznaczający zatrzymanie, z pustym rozliczeniem oraz komunikatem przekazanym
 * jako treść wyniku i opis błędu.
 *
 * @param childKind Rodzaj dziecka, którego dotyczy wynik.
 * @param message Komunikat opisujący przyczynę zatrzymania.
 * @returns Wynik agenta w stanie zatrzymania.
 */
function stoppedCompletion(childKind: AgentChildKind, message: string): AgentCompletion {
  return { status: "stopped", childKind, text: message, accounting: emptyAccounting(), canContinueAgent: false, error: message };
}

/**
 * Uruchamia subagenta synchronicznie i oczekuje na jego wynik. Przekroczenie limitu czasu albo
 * anulowanie daje wynik w stanie zatrzymania, a wyjątek launchera jest sprowadzany do wyniku w
 * stanie niepowodzenia.
 *
 * @param launcher Launcher uruchamiający subagenta.
 * @param spec Specyfikacja subagenta.
 * @param input Wejście narzędzia Agent przekazywane subagentowi.
 * @param outer Zewnętrzny sygnał anulowania.
 * @param maxWaitS Maksymalny czas oczekiwania w sekundach; wartość niedodatnia wyłącza limit czasu.
 * @returns Wynik agenta w stanie ukończenia, zatrzymania albo niepowodzenia.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
