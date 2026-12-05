// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/prompt-query/access.ts
// Responsibility:   moduł wyznacza uprawnienia do poleceń kolejki promptów: rozstrzyga, czy wywołanie pochodzi od Operatora albo od asystenta z wąskim upoważnieniem, odrzuca wywołania nieuprawnione i zgłasza wywołania z rolą Operatora do wykonawcy rdzenia.
// Dependencies:     moduł rdzenia narzędzi (błędy, rola Operatora, kontekst wywołania) oraz moduł modelu kolejki.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, hasOperatorRole } from "../core/index.ts";
import type { Receipt, ToolContext } from "../core/index.ts";
import { OPERATOR_ORIGIN } from "./model.ts";

/**
 * Nazwa narzędzia używana przy zgłaszaniu wywołań do wykonawcy rdzenia.
 */
const TOOL = "PromptQuery";

/**
 * Polecenia dostępne dla asystenta z upoważnieniem: odczyt, dodanie pozycji oraz zmiana
 * kolejności.
 */
const ASSISTANT_COMMANDS: readonly string[] = ["list", "show", "add", "move", "first", "last", "swap", "order"];

/**
 * Rejestruje odmowę w dzienniku audytu i buduje błąd braku roli Operatora.
 */
function denied(context: ToolContext, hint: string): ToolError {
  const command = context.call.command ?? "";
  context.audit({ event: "prompt_query_denied", command, ...(context.call.role === null ? {} : { role: context.call.role }) });
  return new ToolError("operator_required", "Polecenie " + command + " wymaga roli Operatora.", hint);
}

/**
 * Wymaga roli Operatora dla wywołania; w przeciwnym razie zgłasza odmowę ze wskazówką zależną od
 * roli wywołującego.
 *
 * @param context kontekst wywołania narzędzia.
 * @returns Brak wartości; funkcja kończy się normalnie, gdy rola Operatora jest obecna.
 * @throws ToolError o kodzie operator_required, gdy wywołanie nie ma roli Operatora.
 */
function requireOperator(context: ToolContext): void {
  if (hasOperatorRole(context)) return;
  throw denied(context, context.call.role === "assistant" ? "Upoważnienie asystenta obejmuje wyłącznie: " + ASSISTANT_COMMANDS.join(", ") + "." : "Bez tej roli dostępne jest wyłącznie polecenie count.");
}

/**
 * Sprawdza, czy wywołanie niesie upoważnienie asystenta, czyli rolę asystenta oraz niepustą nazwę
 * wykonawcy.
 *
 * @param context kontekst z danymi wywołania.
 * @returns Prawda, gdy upoważnienie asystenta jest obecne.
 */
function hasAssistantGrant(context: Pick<ToolContext, "call">): boolean {
  return context.call.role === "assistant" && (context.call.actor ?? "") !== "";
}

/**
 * Przepuszcza Operatora oraz asystenta z upoważnieniem w granicach ASSISTANT_COMMANDS; pozostałe
 * wywołania odrzuca jak wywołania bez roli Operatora.
 *
 * @param context kontekst wywołania narzędzia.
 * @returns Brak wartości.
 * @throws ToolError o kodzie operator_required, gdy dostęp nie jest dozwolony.
 */
function requireQueueAccess(context: ToolContext): void {
  if (hasOperatorRole(context)) return;
  if (hasAssistantGrant(context) && ASSISTANT_COMMANDS.includes(context.call.command ?? "")) return;
  requireOperator(context);
}

/**
 * Wyznacza pochodzenie treści dodawanej do kolejki: Operator albo nazwa wykonawcy asystenta.
 *
 * @param context kontekst z danymi wywołania.
 * @returns Znacznik pochodzenia treści.
 */
function originOf(context: Pick<ToolContext, "call">): string {
  return hasOperatorRole(context) ? OPERATOR_ORIGIN : (context.call.actor ?? "");
}

/**
 * Funkcja zgłaszająca wywołanie narzędzia do wykonawcy rdzenia; trzeci argument niesie rolę
 * Operatora.
 */
type Submit = (tool: string, input: unknown, options?: { role: "operator" }) => Receipt;

/**
 * Bramka zgłaszająca wywołania z rolą Operatora rdzenia; rolę otrzymuje wyłącznie wywołanie
 * przyjęte przez funkcję zgłaszającą przekazaną do bramki.
 */
class OperatorGate {
  /**
   * Zgłasza wywołanie narzędzia PromptQuery z rolą Operatora.
   *
   * @param submit funkcja zgłaszająca wywołanie do wykonawcy rdzenia.
   * @param input argumenty polecenia.
   * @returns Potwierdzenie przyjęcia wywołania.
   */
  submit(submit: Submit, input: Record<string, unknown>): Receipt {
    return submit(TOOL, input, { role: "operator" });
  }
}

export { ASSISTANT_COMMANDS, hasOperatorRole, hasAssistantGrant, requireOperator, requireQueueAccess, originOf, OperatorGate };
export type { Submit };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
