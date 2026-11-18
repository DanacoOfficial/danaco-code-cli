// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł bramki uprawnień. Odpowiada za złożenie jednej decyzji z trybu operatora, reguł,
// wpisów always-allow, klasyfikatora bezpieczeństwa oraz zakresu narzędzi MCP.

import { allow, ask, deny, reason } from "./decision.ts";
import type { PermissionDecision } from "./decision.ts";
import { bypassActive } from "./modes.ts";
import type { PermissionMode } from "./modes.ts";
import { evaluateRules, matchesPattern } from "./rules.ts";
import type { PermissionRule } from "./rules.ts";
import { validateForAcceptEdits } from "./command.ts";
import type { SafetyClassifier } from "./classifier.ts";

// --- Żądanie uprawnienia i kontekst bramki ---
/** Żądanie uprawnienia: narzędzie, wejście oraz opcjonalny serwer MCP, polecenie i treść. */
interface PermissionRequest {
  tool: string;
  input: unknown;
  mcpServer?: string;
  command?: string;
  content?: string;
}

/** Kontekst bramki: tryb, reguły, always-allow, narzędzia edycji i klasyfikator bezpieczeństwa. */
interface GateContext {
  mode: PermissionMode;
  isBypassAvailable: boolean;
  forRemoteExecution: boolean;
  rules: readonly PermissionRule[];
  alwaysAllow: readonly string[];
  editTools: ReadonlySet<string>;
  classifier: SafetyClassifier;
}

// --- Rozstrzygnięcie uprawnienia dla jednego żądania ---
/**
 * Składa decyzję po kolei: bypass, always-allow, reguły odmowy i pytania, klasyfikator, reguły
 * zezwolenia, tryb acceptEdits (edycje i bezpieczne polecenia), dontAsk, na końcu pytanie domyślne.
 */
async function evaluate(request: PermissionRequest, context: GateContext): Promise<PermissionDecision> {
  const tool = request.tool;
  if (bypassActive(context.mode, context.isBypassAvailable, context.forRemoteExecution))
    return allow(reason("mode", "bypassPermissions skips the permission gate"));

  for (const pattern of context.alwaysAllow)
    if (matchesPattern(pattern, tool)) return allow(reason("rule", "matched an always-allow entry"));

  const ruled = evaluateRules(context.rules, tool, request.content);
  if (ruled === "deny") return deny(reason("rule", "denied by a permission rule"));
  if (ruled === "ask") return ask(reason("rule", "a permission rule requires confirmation"));

  if (context.classifier.enabled) {
    const verdict = await context.classifier.classify(request);
    if (verdict.incomplete === true)
      return ask(reason("safetyCheck", "the safety check could not complete"), { checkIncomplete: true });
    if (!verdict.approvable) {
      const detail = verdict.reason ?? "blocked by the safety check";
      return verdict.suggestions !== undefined
        ? deny(reason("safetyCheck", detail), { suggestions: verdict.suggestions })
        : deny(reason("safetyCheck", detail));
    }
  }

  if (ruled === "allow") return allow(reason("rule", "allowed by a permission rule"));

  if (context.mode === "acceptEdits") {
    if (context.editTools.has(tool)) return allow(reason("mode", "acceptEdits auto-accepts edit tools"));
    if (request.command !== undefined && validateForAcceptEdits(request.command) === "allow")
      return allow(reason("mode", "acceptEdits auto-accepts a safe command"));
  }

  if (context.mode === "dontAsk") return allow(reason("mode", "dontAsk skips confirmation"));

  return ask(reason("default", "confirmation required by default"));
}

export { evaluate };
export type { PermissionRequest, GateContext };
