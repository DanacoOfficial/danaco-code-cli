// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError, hasOperatorRole } from "../core/index.ts";
import type { Receipt, ToolContext } from "../core/index.ts";
import { OPERATOR_ORIGIN } from "./model.ts";

const TOOL = "PromptQuery";

/** Polecenia upoważnienia asystenta: odczyt, dodanie pozycji i zmiana kolejności. */
const ASSISTANT_COMMANDS: readonly string[] = ["list", "show", "add", "move", "first", "last", "swap", "order"];

function denied(context: ToolContext, hint: string): ToolError {
  const command = context.call.command ?? "";
  context.audit({ event: "prompt_query_denied", command, ...(context.call.role === null ? {} : { role: context.call.role }) });
  return new ToolError("operator_required", "Polecenie " + command + " wymaga roli Operatora.", hint);
}

function requireOperator(context: ToolContext): void {
  if (hasOperatorRole(context)) return;
  throw denied(context, context.call.role === "assistant" ? "Upoważnienie asystenta obejmuje wyłącznie: " + ASSISTANT_COMMANDS.join(", ") + "." : "Bez tej roli dostępne jest wyłącznie polecenie count.");
}

function hasAssistantGrant(context: Pick<ToolContext, "call">): boolean {
  return context.call.role === "assistant" && (context.call.actor ?? "") !== "";
}

/** Przepuszcza Operatora oraz asystenta w granicach `ASSISTANT_COMMANDS`. */
function requireQueueAccess(context: ToolContext): void {
  if (hasOperatorRole(context)) return;
  if (hasAssistantGrant(context) && ASSISTANT_COMMANDS.includes(context.call.command ?? "")) return;
  requireOperator(context);
}

function originOf(context: Pick<ToolContext, "call">): string {
  return hasOperatorRole(context) ? OPERATOR_ORIGIN : (context.call.actor ?? "");
}

/** Zgłoszenie wywołania wykonawcy rdzenia; trzeci argument niesie rolę Operatora. */
type Submit = (tool: string, input: unknown, options?: { role: "operator" }) => Receipt;

/** Zgłasza wywołania z rolą Operatora rdzenia; rolę ma wyłącznie wywołanie przyjęte przez `submit` tej bramki. */
class OperatorGate {
  submit(submit: Submit, input: Record<string, unknown>): Receipt {
    return submit(TOOL, input, { role: "operator" });
  }
}

export { ASSISTANT_COMMANDS, hasOperatorRole, hasAssistantGrant, requireOperator, requireQueueAccess, originOf, OperatorGate };
export type { Submit };
