// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hooki zgłoszone przez klienta w żądaniu `initialize` działają w tym samym łańcuchu co hooki
// Code CLI, dlatego każdy z nich jest rejestrowany jako zwykły handler, który pyta klienta
// żądaniem `hook_callback` i zamienia jego odpowiedź na decyzję łańcucha.

import type { HookRegistry } from "../hooks/registry.ts";
import type { HookDecision, HookHandler, HookTarget } from "../hooks/types.ts";
import type { ControlRequests } from "./requests.ts";

/** Dopasowanie hooka z żądania `initialize`; `timeout` jest podawany w sekundach. */
interface ClientHookMatcher {
  matcher?: string;
  hookCallbackIds: string[];
  timeout?: number;
  onFailure?: "continue" | "block";
}

interface HookOutput {
  continue?: boolean;
  stopReason?: string;
  decision?: "approve" | "block";
  reason?: string;
  systemMessage?: string;
  hookSpecificOutput?: {
    hookEventName?: string;
    permissionDecision?: "allow" | "deny" | "ask";
    permissionDecisionReason?: string;
    updatedInput?: Record<string, unknown>;
    additionalContext?: string;
  };
}

// Pierwowzór porównuje wzorzec z innym polem zależnie od zdarzenia; zdarzenia bez takiego pola
// pasują do każdego wzorca.
function matcherSubject(payload: Record<string, unknown>): unknown {
  switch (payload.hook_event_name) {
    case "PreToolUse":
    case "PostToolUse":
    case "PostToolUseFailure":
    case "PermissionRequest":
    case "PermissionDenied":
      return payload.tool_name;
    case "UserPromptExpansion":
      return payload.command_name;
    case "SessionStart":
      return payload.source;
    case "Setup":
    case "PreCompact":
    case "PostCompact":
      return payload.trigger;
    default:
      return undefined;
  }
}

/**
 * Wzorzec złożony z samych nazw jest listą rozdzieloną znakiem `|` i wymaga równości, a każdy
 * inny jest wyrażeniem regularnym. Błędne wyrażenie nie pasuje do niczego, tak jak w pierwowzorze.
 */
function matches(matcher: string | undefined, payload: Record<string, unknown>): boolean {
  if (!matcher || matcher === "*") return true;
  const subject = matcherSubject(payload);
  if (typeof subject !== "string") return true;
  if (/^[a-zA-Z0-9_|]+$/.test(matcher)) {
    return matcher.split("|").map((name) => name.trim()).includes(subject);
  }
  try {
    return new RegExp(matcher).test(subject);
  } catch {
    return false;
  }
}

function toDecision(output: HookOutput, payload: Record<string, unknown>): HookDecision {
  const specific = output.hookSpecificOutput;
  const decision: HookDecision = {};
  if (output.decision === "approve") decision.action = "allow";
  if (output.decision === "block") decision.action = "deny";
  if (specific?.permissionDecision) decision.action = specific.permissionDecision;
  if (output.continue === false) decision.action = "deny";
  const stated = specific?.permissionDecisionReason ?? output.reason;
  const reason = output.continue === false ? output.stopReason : stated;
  if (reason !== undefined) decision.reason = reason;
  if (specific?.additionalContext) decision.context = specific.additionalContext;
  if (output.systemMessage) decision.notice = output.systemMessage;
  if (specific?.updatedInput) {
    decision.mutatedInput = { ...payload, tool_input: specific.updatedInput };
  }
  return decision;
}

/**
 * Błąd klienta przy `onFailure: "block"` zatrzymuje działanie, a przy domyślnym `continue` hook
 * nie ma wpływu na wynik; komunikat odmowy powtarza tekst pierwowzoru.
 */
function clientHandler(
  callbackId: string,
  matcher: ClientHookMatcher,
  requests: ControlRequests,
  defaultTimeoutMs: number,
): HookHandler {
  return {
    name: `client-hook:${callbackId}`,
    budgetMs: matcher.timeout !== undefined ? matcher.timeout * 1000 : defaultTimeoutMs,
    async run(payload, context) {
      const input = payload as Record<string, unknown>;
      if (!matches(matcher.matcher, input)) return;
      const toolUseId = typeof input.tool_use_id === "string" ? input.tool_use_id : undefined;
      const body = {
        subtype: "hook_callback" as const,
        callback_id: callbackId,
        input,
        ...(toolUseId ? { tool_use_id: toolUseId } : {}),
      };
      try {
        const output = await requests.send(body, {
          signal: context.signal,
          parse: (value) => (value ?? {}) as HookOutput,
        });
        return toDecision(output, input);
      } catch {
        if (matcher.onFailure !== "block") return;
        const cause = "the SDK host replied with an error or an invalid answer";
        return { action: "deny", reason: `Hook callback ${callbackId} failed: ${cause}.` };
      }
    },
  };
}

/** Zwraca funkcję wyrejestrowania, bo ponowne `initialize` zastępuje poprzedni zestaw hooków. */
function registerClientHooks(
  registry: HookRegistry,
  hooks: Record<string, ClientHookMatcher[]>,
  requests: ControlRequests,
  defaultTimeoutMs: number,
): () => void {
  const removers: (() => void)[] = [];
  for (const [event, matchers] of Object.entries(hooks)) {
    for (const matcher of matchers) {
      for (const callbackId of matcher.hookCallbackIds) {
        const handler = clientHandler(callbackId, matcher, requests, defaultTimeoutMs);
        removers.push(registry.register(event as HookTarget, handler));
      }
    }
  }
  return () => {
    for (const remove of removers) remove();
  };
}

export { matches, toDecision, registerClientHooks };
export type { ClientHookMatcher, HookOutput };
