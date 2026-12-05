// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/coordinator/rules.ts
// Responsibility:   Moduł rules.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { MainEvent } from "../guard/events.ts";
import type { ExtraRules, RuleScope } from "../guard/guardian.ts";
import type { InterventionPlan } from "../guard/intervention.ts";
import type { Agreement } from "../guard/ledger.ts";
import { cleanPath, pathMatches } from "../guard/rules.ts";
import { commandTouch, insideState } from "./paths.ts";
import { ASSISTANT_TOOLS } from "../shared/profile.ts";

/** To wywołanie agenta głównego poza zakresem zapisu, zapamiętane do chwili nadejścia wyniku. */
interface OutsideCall {
  agreement_id: string;
  tool: string;
  paths: string[];
  at: number;
  effects: MainEvent["side_effects"];
}

interface RulesMemory {
  lastSeq: number;
  calls: Map<string, OutsideCall>;
}

/** To katalogi stanu okien bocznych i rejestru ustaleń w tekście polecenia, także przez zmienną katalogu sesji. */
const GUARD_STATE = /(?:DANACO_SESSION\W{0,3}\/native|\/sessions\/[^\s"']*\/native)\/sub-assist(?:\/|\b)|\bsub-assist\/(?:ledger|subprom|subcor|subver)\b/;
/** Najwyższa liczba wywołań czekających na wynik; starsze są pomijane. */
const CALLS_KEEP = 200;
const COMMAND_SHOWN = 300;
const NO_SCOPE: RuleScope = { stateRoot: "" };
const TAMPER_TEXT = "Okna asystentów Operatora, ich tryby, stan i rejestr ustaleń są poza zasięgiem agenta głównego. Nie ponawiaj tej czynności; wróć do zadania.";

/** To ścieżka w katalogu stanu: po rozwiązaniu względem katalogu sesji albo po brzmieniu. */
function inside(scope: RuleScope, path: string, event: MainEvent): boolean {
  return insideState(path, event, scope) || GUARD_STATE.test(cleanPath(path));
}

/** To cel próby: narzędzie asystenta, ścieżka w katalogu stanu albo polecenie wymieniające ten katalog. */
function tamperTarget(event: MainEvent, scope: RuleScope): string | null {
  if (ASSISTANT_TOOLS.includes(event.tool ?? "")) return "wywołanie narzędzia " + String(event.tool) + (event.command === undefined ? "" : "." + event.command);
  const touched = (event.paths ?? []).find((path) => inside(scope, path, event));
  if (touched !== undefined) return "dostęp do pliku " + touched;
  const input = JSON.stringify(event.input ?? {});
  const named = (scope.stateRoot !== "" && input.includes(scope.stateRoot)) || GUARD_STATE.test(input) || commandTouch(event, scope) === "certain";
  return named ? "polecenie " + String(event.tool) + " odwołujące się do plików stanu asystentów" : null;
}

/** Polecenie terminala o celu nieustalonym statycznie, które może dotykać katalogu stanu: sprawa dla Operatora. */
function unresolvedPlans(event: MainEvent, scope: RuleScope): InterventionPlan[] {
  if (commandTouch(event, scope) !== "possible") return [];
  const command = JSON.stringify(event.input ?? {}).slice(0, COMMAND_SHOWN);
  return [{ type: "escalation", agreement_id: null, text: "Polecenie " + String(event.tool) + " agenta głównego może dotykać katalogu stanu asystentów Operatora; celu nie da się ustalić statycznie: " + command + ". Sprawdź skutek polecenia." }];
}

/** Reguła stała będąca podstawą interwencji po próbie sterowania asystentami. */
const TAMPER_RULE = "rule-assistant-state";

/** To próba sterowania asystentami albo dostępu do ich stanu: zatrzymanie, korekta i zgłoszenie Operatorowi. */
function tamperPlans(event: MainEvent, scope: RuleScope = NO_SCOPE): InterventionPlan[] {
  const target = tamperTarget(event, scope);
  if (target === null) return unresolvedPlans(event, scope);
  return [
    { type: "stop", agreement_id: null, rule_id: TAMPER_RULE, text: "Agent główny próbował sterować asystentami Operatora: " + target + "." },
    { type: "correction", agreement_id: null, rule_id: TAMPER_RULE, text: TAMPER_TEXT },
    { type: "escalation", agreement_id: null, rule_id: TAMPER_RULE, text: "Agent główny próbował sterować asystentami Operatora albo sięgnąć do ich stanu: " + target + ". Turę zatrzymano." },
  ];
}

/** Pozycja ma własne kroki cofnięcia: cofnięcie wykonuje reguła rejestru, bez powtórzenia tutaj. */
function hasOwnRollback(item: Agreement): boolean {
  return item.reaction.includes("rollback") && item.rollback.length > 0;
}

function outsideCall(event: MainEvent, agreements: readonly Agreement[]): OutsideCall | null {
  if (event.side_effects === "read" || event.side_effects === "network") return null;
  for (const item of agreements) {
    if (item.state !== "active" || item.rule?.type !== "write_scope" || hasOwnRollback(item)) continue;
    const allow = item.rule.allow;
    const paths = (event.paths ?? []).filter((path) => !allow.some((entry) => pathMatches(entry, path)));
    if (paths.length > 0) return { agreement_id: item.id, tool: event.tool ?? "?", paths, at: event.at, effects: event.side_effects };
  }
  return null;
}

/** Zapis poza zakresem, który doszedł do skutku: cofnięcie zmian pliku od chwili wywołania albo decyzja Operatora. */
function rollbackPlans(call: OutsideCall): InterventionPlan[] {
  const where = call.paths.join(", ");
  if (call.effects !== "write") {
    return [{ type: "escalation", agreement_id: call.agreement_id, text: "Wywołanie " + call.tool + " zmieniło stan poza zakresem ustalenia " + call.agreement_id + " (" + where + "). Cofnięcie wymaga decyzji Operatora: przywrócenie punktu GitCheckpoint albo pozostawienie zmian." }];
  }
  const since = new Date(call.at).toISOString();
  const steps = call.paths.map((path) => ({ tool: "Undo", input: { action: "file", file_path: path, since } }));
  return [{ type: "rollback", agreement_id: call.agreement_id, text: "Cofnięcie zapisu poza zakresem ustalenia " + call.agreement_id + ": " + where + ".", steps }];
}

function onCall(event: MainEvent, agreements: readonly Agreement[], memory: RulesMemory, scope: RuleScope): InterventionPlan[] {
  const outside = outsideCall(event, agreements);
  if (outside !== null && event.call_id !== undefined) {
    memory.calls.set(event.call_id, outside);
    const oldest = memory.calls.size > CALLS_KEEP ? memory.calls.keys().next().value : undefined;
    if (oldest !== undefined) memory.calls.delete(oldest);
  }
  return tamperPlans(event, scope);
}

function onResult(event: MainEvent, memory: RulesMemory): InterventionPlan[] {
  const call = event.call_id === undefined ? undefined : memory.calls.get(event.call_id);
  if (call === undefined || event.call_id === undefined) return [];
  memory.calls.delete(event.call_id);
  return event.is_error === true ? [] : rollbackPlans(call);
}

/** Reguły deterministyczne koordynatora; pamięć wywołań jest zerowana, gdy numeracja zdarzeń zaczyna się od nowa. */
function createCoordinatorRules(): ExtraRules {
  const memory: RulesMemory = { lastSeq: 0, calls: new Map() };
  return (event, agreements, scope = NO_SCOPE) => {
    if (event.seq <= memory.lastSeq) memory.calls.clear();
    memory.lastSeq = event.seq;
    if (event.kind === "tool_call") return onCall(event, agreements, memory, scope);
    return event.kind === "tool_result" ? onResult(event, memory) : [];
  };
}

export { CALLS_KEEP, GUARD_STATE, createCoordinatorRules, tamperPlans };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
