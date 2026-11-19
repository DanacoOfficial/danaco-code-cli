// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError, hasOperatorRole } from "../core/index.ts";
import type { Receipt, ToolContext } from "../core/index.ts";

const TOOL = "PromptQuery";

function requireOperator(context: ToolContext): void {
  if (hasOperatorRole(context)) return;
  const command = context.call.command ?? "";
  context.audit({ event: "prompt_query_denied", command });
  throw new ToolError("operator_required", "Polecenie " + command + " wymaga roli Operatora.", "Bez tej roli dostępne jest wyłącznie polecenie count.");
}

/** Zgłoszenie wywołania wykonawcy rdzenia; trzeci argument niesie rolę Operatora. */
type Submit = (tool: string, input: unknown, options?: { role: "operator" }) => Receipt;

/** Zgłasza wywołania z rolą Operatora rdzenia; rolę ma wyłącznie wywołanie przyjęte przez `submit` tej bramki. */
class OperatorGate {
  submit(submit: Submit, input: Record<string, unknown>): Receipt {
    return submit(TOOL, input, { role: "operator" });
  }
}

export { hasOperatorRole, requireOperator, OperatorGate };
export type { Submit };
