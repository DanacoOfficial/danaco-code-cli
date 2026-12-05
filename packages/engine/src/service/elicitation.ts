// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/service/elicitation.ts
// Responsibility:   moduł przekazuje prośbę serwera MCP o dane użytkownika do klienta w postaci żądania `elicitation` oraz interpretuje odpowiedź klienta, sprowadzając ją do jednej z dopuszczalnych akcji: przyjęcia, odrzucenia albo anulowania.
// Dependencies:     typy `ElicitationRequest` oraz `ElicitationResult` z modułu protokołu sektora service; typ `ControlRequests` z modułu żądań sterujących sektora service.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ElicitationRequest, ElicitationResult } from "./protocol.ts";
import type { ControlRequests } from "./requests.ts";

/** Dopuszczalne akcje odpowiedzi na prośbę o dane użytkownika: przyjęcie, odrzucenie, anulowanie. */
const ACTIONS: readonly string[] = ["accept", "decline", "cancel"];

/**
 * Interpretuje odpowiedź klienta na prośbę o dane użytkownika.
 *
 * Odpowiedź z akcją spoza zbioru dopuszczalnych akcji jest traktowana jak anulowanie. Dla akcji
 * przyjęcia treść jest dołączana wyłącznie wtedy, gdy stanowi obiekt.
 *
 * @param value Surowa odpowiedź klienta.
 * @returns Znormalizowany wynik prośby o dane użytkownika.
 */
function parseElicitationResult(value: unknown): ElicitationResult {
  const answer = (value ?? {}) as { action?: unknown; content?: unknown };
  if (!ACTIONS.includes(answer.action as string)) return { action: "cancel" };
  if (answer.action === "accept") {
    const object = typeof answer.content === "object" && answer.content !== null;
    const content = object ? (answer.content as Record<string, unknown>) : undefined;
    return content ? { action: "accept", content } : { action: "accept" };
  }
  return { action: answer.action as "decline" | "cancel" };
}

/**
 * Wysyła do klienta żądanie `elicitation` i zwraca zinterpretowany wynik.
 *
 * @param requests Kanał żądań sterujących kierowanych do klienta.
 * @param body Treść żądania prośby o dane użytkownika.
 * @param signal Opcjonalny sygnał przerwania oczekiwania na odpowiedź.
 * @returns Obietnica znormalizowanego wyniku prośby o dane użytkownika.
 */
function requestElicitation(
  requests: ControlRequests,
  body: ElicitationRequest,
  signal?: AbortSignal,
): Promise<ElicitationResult> {
  const parse = parseElicitationResult;
  return requests.send(body, signal ? { parse, signal } : { parse });
}

export { ACTIONS, parseElicitationResult, requestElicitation };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
