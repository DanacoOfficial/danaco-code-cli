// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/debug-lock.ts
// Responsibility:   Moduł debug-lock.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator/debug-lock — blokada końca tury agenta debugowania.
 *
 * Odpowiedzialność: moduł uruchamia pętlę Code CLI z blokadą końca tury agenta debugowania; odmowa
 * zakończenia tury zgłoszona przez blokadę wraca do modelu jako wiadomość, a praca trwa dalej.
 *
 * Zależności: moduł korzysta z pętli agenta Code CLI oraz z typu blokady końca tury sektora agentów
 * debugowania.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { runLoop } from "../engine/loop.ts";
import type { LoopOptions, LoopResult } from "../engine/loop.ts";
import type { TurnEndLock } from "../tools/native/agents/debug/index.ts";

/**
 * Opcje pętli z blokadą końca tury; narzędzia i wykonanie wywołań dostarcza blokada, dlatego te pola są pomijane.
 */
type LockedOptions = Omit<LoopOptions, "tools" | "execute">;

/**
 * Wynik pętli z blokadą końca tury, uzupełniony o liczbę odrzuconych prób zakończenia tury.
 */
interface LockedResult extends LoopResult {
  rejected: number;
}

type Run = (options: LoopOptions) => Promise<LoopResult>;

function lastText(result: LoopResult): string {
  return (result.last?.content ?? []).map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** Odmowa `lock.endTurn` wraca do modelu jako wiadomość i praca trwa dalej. */
async function runLockedLoop(options: LockedOptions, lock: TurnEndLock, run: Run = runLoop): Promise<LockedResult> {
  const locked: LoopOptions = {
    ...options,
    tools: lock.tools().map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })),
    execute: async (call) => {
      const outcome = await lock.call(call.name, call.input);
      return { content: outcome.text, isError: outcome.isError };
    },
  };
  let rejected = 0;
  let turns = 0;
  for (;;) {
    const result = await run(locked);
    turns += result.turns;
    if (result.end !== "completed") return { ...result, turns, rejected };
    const verdict = lock.endTurn(lastText(result));
    if (verdict.allowed) return { ...result, turns, rejected };
    rejected += 1;
    options.history.push({ role: "user", content: verdict.text });
  }
}

export { runLockedLoop };
export type { LockedOptions, LockedResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
