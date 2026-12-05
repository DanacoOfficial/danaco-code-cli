// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/access.ts
// Responsibility:   Moduł access.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, hasOperatorRole } from "../../core/index.ts";
import type { Receipt, ToolContext } from "../../core/index.ts";
import { ASSISTANT_IDS, profileOf } from "./profile.ts";
import type { AssistantId } from "./profile.ts";

function requireOperator(context: ToolContext): void {
  if (hasOperatorRole(context)) return;
  const command = context.call.command ?? "";
  context.audit({ event: "sub_assist_denied", tool: context.call.tool, command });
  throw new ToolError("operator_required", "Polecenie " + command + " wymaga roli Operatora.", "Asystenci boczni obsługują wyłącznie Operatora; agent nie steruje nimi, nie zmienia ich trybu i nie czyta ich stanu.");
}

/** Rola Operatora albo upoważnienie wywołania zgłoszonego przez model asystenta. */
type SubmitRole = { role: "operator" } | { role: "assistant"; actor: string };

type Submit = (tool: string, input: unknown, options?: SubmitRole) => Receipt;

/** Zgłasza wywołania z rolą Operatora rdzenia; rolę ma wyłącznie wywołanie przyjęte przez `submit` tej bramki. */
class OperatorGate {
  readonly #issued = new Set<string>();

  /** Wywołanie narzędzia asystenta w roli Operatora; bez wskazania asystenta trafia do asystenta promptu. */
  submit(submit: Submit, input: Record<string, unknown>, assistant: AssistantId = "subprom"): Receipt {
    if (!ASSISTANT_IDS.includes(assistant)) throw new ToolError("invalid_argument", "Nieznany asystent: " + String(assistant) + ".");
    const receipt = submit(profileOf(assistant).tool, input, { role: "operator" });
    if (receipt.accepted && receipt.id !== null) this.#issued.add(receipt.id);
    return receipt;
  }

  /** Zdarzenia zadań przyjętych tą drogą należą do okien bocznych. */
  owns(id: string): boolean {
    return this.#issued.has(id);
  }
}

export { hasOperatorRole, requireOperator, OperatorGate };
export type { Submit, SubmitRole };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
