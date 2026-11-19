// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Prośba serwera MCP o dane użytkownika jest przekazywana do klienta żądaniem `elicitation`, jak w pierwowzorze.

import type { ElicitationRequest, ElicitationResult } from "./protocol.ts";
import type { ControlRequests } from "./requests.ts";

const ACTIONS: readonly string[] = ["accept", "decline", "cancel"];

// Odpowiedź spoza trzech akcji jest traktowana jak anulowanie.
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

function requestElicitation(
  requests: ControlRequests,
  body: ElicitationRequest,
  signal?: AbortSignal,
): Promise<ElicitationResult> {
  const parse = parseElicitationResult;
  return requests.send(body, signal ? { parse, signal } : { parse });
}

export { ACTIONS, parseElicitationResult, requestElicitation };
