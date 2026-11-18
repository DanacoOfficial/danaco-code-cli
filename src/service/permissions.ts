// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Bramka uprawnień trybu usługi rozstrzyga wywołania narzędzi według trybu uprawnień sesji. Gdy
// tryb wymaga zgody, pyta klienta żądaniem sterującym `can_use_tool`, odczytuje odpowiedź i
// zapisuje odmowy do wyniku tury.

import type { PermissionDecision, PermissionRequest } from "../tools/tool.ts";
import type { PermissionResult } from "./protocol.ts";
import type { ControlRequests } from "./requests.ts";
import type { SessionState } from "./state.ts";

/** Powód odmowy w trybie planowania, który nie pozwala na narzędzia zmieniające stan. */
const PLAN_REASON = "Plan mode does not allow tools that change state.";

/** Powód odmowy w trybie bez pytań, gdy narzędzie wymaga zgody. */
const DONT_ASK_REASON = "This tool needs approval and permission prompts are off.";

/** Komunikat odmowy, gdy żądanie o zgodę nie dostało poprawnej odpowiedzi. */
const PERMISSION_FAILED = "Tool permission request failed";

/**
 * Sprawdza odpowiedź klienta na `can_use_tool`. Zgoda wymaga zachowania `allow`, odmowa
 * zachowania `deny` z komunikatem; każdy inny kształt jest błędem odpowiedzi.
 */
function parsePermissionResult(value: unknown): PermissionResult {
  if (typeof value !== "object" || value === null) throw new Error("Invalid permission response");
  const answer = value as Record<string, unknown>;
  if (answer.behavior === "allow") return answer as unknown as PermissionResult;
  if (answer.behavior === "deny" && typeof answer.message === "string") {
    return answer as unknown as PermissionResult;
  }
  throw new Error("Invalid permission response");
}

/** Zależności bramki: stan sesji, menedżer żądań i identyfikator wykonywanego narzędzia. */
interface GateDeps {
  state: SessionState;
  requests: ControlRequests;
  currentToolUseId: () => string;
  signal: () => AbortSignal | undefined;
}

/** Zwraca decyzję wynikającą wyłącznie z trybu uprawnień albo `undefined`, gdy trzeba zapytać. */
function decideByMode(
  state: SessionState,
  request: PermissionRequest,
): PermissionDecision | undefined {
  if (request.sideEffects === "read") return { behavior: "allow" };
  switch (state.permissionMode) {
    case "bypassPermissions":
      return { behavior: "allow" };
    case "acceptEdits":
      return request.sideEffects === "write" ? { behavior: "allow" } : undefined;
    case "plan":
      return { behavior: "deny", reason: PLAN_REASON };
    case "dontAsk":
      return { behavior: "deny", reason: DONT_ASK_REASON };
    default:
      return undefined;
  }
}

function recordDenial(state: SessionState, request: PermissionRequest, toolUseId: string): void {
  const denial = { tool_name: request.tool, tool_use_id: toolUseId, tool_input: request.input };
  state.denials.push(denial);
}

/**
 * Tworzy bramkę uprawnień. Tryb sesji rozstrzyga sam, gdy może; w pozostałych razach bramka pyta
 * klienta i tłumaczy jego odpowiedź na decyzję, a odpowiedź błędna, odmowna albo brak odpowiedzi
 * po zamknięciu wejścia kończą się odmową z opisem.
 */
function createPermissionGate(deps: GateDeps) {
  return async (request: PermissionRequest): Promise<PermissionDecision> => {
    const decided = decideByMode(deps.state, request);
    const toolUseId = deps.currentToolUseId();
    if (decided) {
      if (decided.behavior === "deny") recordDenial(deps.state, request, toolUseId);
      return decided;
    }
    try {
      const signal = deps.signal();
      const body = {
        subtype: "can_use_tool" as const,
        tool_name: request.tool,
        input: request.input,
        tool_use_id: toolUseId,
      };
      const options = { parse: parsePermissionResult, ...(signal ? { signal } : {}) };
      const answer = await deps.requests.send(body, options);
      if (answer.behavior === "allow") {
        return answer.updatedInput
          ? { behavior: "allow", updatedInput: answer.updatedInput }
          : { behavior: "allow" };
      }
      recordDenial(deps.state, request, toolUseId);
      return { behavior: "deny", reason: answer.message };
    } catch (failure) {
      recordDenial(deps.state, request, toolUseId);
      const name = failure instanceof Error ? `${failure.name}: ${failure.message}` : `${failure}`;
      return { behavior: "deny", reason: `${PERMISSION_FAILED}: ${name}` };
    }
  };
}

export {
  PLAN_REASON,
  DONT_ASK_REASON,
  PERMISSION_FAILED,
  parsePermissionResult,
  decideByMode,
  createPermissionGate,
};
export type { GateDeps };
