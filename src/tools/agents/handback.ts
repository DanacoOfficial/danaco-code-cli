// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie zwrotu pracy subagenta do agenta nadrzędnego.
// Odpowiedzialność: moduł definiuje narzędzie SubagentHandback, które przyjmuje od subagenta zwrot
// pracy w ustalonym schemacie obejmującym streszczenie, szczegóły, artefakty i dalsze kroki, a
// następnie udostępnia go agentowi nadrzędnemu; zwrot można wyłączyć zmienną środowiskową
// DANACO_AGENT_HANDBACK_ENABLE.
// Zależności: moduł korzysta z konstruktorów widoków, z typu błędu i typów narzędzia, z funkcji
// pomocniczych i kontroli uprawnień podsystemu, z konfiguracji ustawień agentów i limitów oraz z
// typów współdzielonych opisujących raport i wynik zwrotu pracy.

import { keyValue, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry, ViewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { flatSchema, requirePermission, textArgument } from "./common.ts";
import { readAgentsSettings } from "./config.ts";
import type { AgentsSettings } from "./config.ts";
import { readAgentToolLimits } from "./limits.ts";
import type { HandbackOutcome, HandbackReport } from "../../agents/shared-types.ts";

/**
 * Odczytuje argument będący listą niepustych napisów, sprawdzając liczbę elementów oraz długość
 * każdego z nich; brak wartości daje wartość niezdefiniowaną.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param maxItems Maksymalna dopuszczalna liczba elementów listy.
 * @param maxChars Maksymalna dopuszczalna długość pojedynczego elementu.
 * @returns Lista przyciętych napisów albo wartość niezdefiniowana przy braku wartości.
 * @throws Błąd niepoprawnego argumentu, gdy wartość nie jest listą niepustych napisów we właściwych granicach.
 */
function stringArrayArgument(input: Record<string, unknown>, name: string, maxItems: number, maxChars: number): string[] | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > maxItems || !value.every((item) => typeof item === "string" && item.trim().length > 0 && item.length <= maxChars))
    throw new ToolError("invalid_argument", "Field " + name + " must be a list of at most " + String(maxItems) + " non-empty strings up to " + String(maxChars) + " characters.");
  return (value as string[]).map((item) => item.trim());
}

/**
 * Odczytuje i waliduje raport zwrotu pracy z wejścia: wymagane streszczenie oraz opcjonalne
 * szczegóły, artefakty i dalsze kroki.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param settings Ustawienia podsystemu agentów z granicami długości pól.
 * @returns Raport zwrotu pracy złożony z pól obecnych w wejściu.
 * @throws Błąd niepoprawnego argumentu, gdy pól nie da się zweryfikować względem granic.
 */
function readHandbackReport(input: Record<string, unknown>, settings: AgentsSettings): HandbackReport {
  const summary = textArgument(input, "summary", true, 1, settings.GOAL_LIMIT * 4);
  const details = textArgument(input, "details", false, 1, settings.MESSAGE_MAX_CHARS);
  const artifacts = stringArrayArgument(input, "artifacts", settings.MAX_SCOPE_DIRS, settings.DIRECTORY_MAX_CHARS);
  const nextSteps = stringArrayArgument(input, "next_steps", settings.REQUEST_MAX, settings.REFERENCE_MAX_CHARS);
  const report: HandbackReport = { summary };
  if (details.length > 0) report.details = details;
  if (artifacts !== undefined) report.artifacts = artifacts;
  if (nextSteps !== undefined) report.nextSteps = nextSteps;
  return report;
}

/**
 * Ocenia raport zwrotu pracy względem włączenia funkcji zwrotu: zwrot wyłączony daje wynik
 * odrzucenia, a zwrot włączony wynik akceptacji z raportem.
 *
 * @param report Raport zwrotu pracy.
 * @param enabled Wartość logiczna wskazująca, czy funkcja zwrotu jest włączona.
 * @returns Wynik zwrotu pracy: akceptacja z raportem albo odrzucenie z przyczyną.
 */
function evaluateHandback(report: HandbackReport, enabled: boolean): HandbackOutcome {
  if (!enabled) return { accepted: false, reason: "Handback is disabled (DANACO_AGENT_HANDBACK_ENABLE=false)." };
  return { accepted: true, report };
}

/**
 * Buduje model widoku wyniku zwrotu pracy: pola akceptacji i streszczenia dla zwrotu przyjętego albo
 * pola odrzucenia i przyczyny dla zwrotu odrzuconego.
 *
 * @param outcome Wynik zwrotu pracy.
 * @returns Model widoku wyniku zwrotu pracy.
 */
function handbackView(outcome: HandbackOutcome): ViewModel {
  const entries: KeyValueEntry[] = outcome.accepted
    ? [{ key: "accepted", value: "true", severity: "success" }, { key: "summary", value: outcome.report.summary }]
    : [{ key: "accepted", value: "false", severity: "warning" }, { key: "reason", value: outcome.reason }];
  return viewModel(withId(keyValue(entries), "handback"));
}

/**
 * Wykonuje narzędzie SubagentHandback: sprawdza uprawnienie odczytu, odczytuje raport zwrotu pracy,
 * ocenia go względem włączenia funkcji zwrotu i zwraca wynik z widokiem oraz opisem tekstowym.
 *
 * @param input Obiekt wejścia narzędzia z raportem zwrotu pracy.
 * @param context Kontekst wywołania narzędzia ze środowiskiem i kontrolą uprawnień.
 * @returns Wynik narzędzia z widokiem, danymi strukturalnymi i opisem tekstowym; zwrot odrzucony oznaczany jest jako błąd.
 * @throws Błąd uprawnienia albo błąd niepoprawnego argumentu zgodnie z walidacją wejścia.
 */
async function runHandback(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readAgentsSettings(context.env);
  await requirePermission(context, "SubagentHandback", "read", input);
  const report = readHandbackReport(input, settings);
  const enabled = readAgentToolLimits(context.env).HANDBACK_ENABLE;
  const outcome = evaluateHandback(report, enabled);
  const text = outcome.accepted ? "Handback accepted: " + report.summary : "Handback rejected: " + outcome.reason;
  return { view: handbackView(outcome), data: { outcome }, text, isError: !outcome.accepted };
}

/**
 * Buduje definicję narzędzia SubagentHandback wraz z opisem i schematem wejścia, w którym granice
 * długości pól pochodzą z przekazanych ustawień.
 *
 * @param settings Ustawienia podsystemu agentów z granicami długości pól.
 * @returns Definicja narzędzia SubagentHandback.
 */
function subagentHandbackTool(settings: AgentsSettings): ToolDefinition {
  return {
    name: "SubagentHandback",
    title: "Hand work back to the parent",
    description: "Returns the subagent's work to the parent agent in a fixed schema: a short summary, optional details, produced artifacts and next steps. The parent reads it as the subagent result.",
    inputSchema: flatSchema({
      summary: { type: "string", minLength: 1, maxLength: settings.GOAL_LIMIT * 4, description: "Short recap of what was done and the outcome. Default: none (required)." },
      details: { type: "string", maxLength: settings.MESSAGE_MAX_CHARS, description: "Longer explanation for the parent. Default: none." },
      artifacts: { type: "array", items: { type: "string", minLength: 1, maxLength: settings.DIRECTORY_MAX_CHARS }, description: "Paths or identifiers of produced artifacts. Default: none." },
      next_steps: { type: "array", items: { type: "string", minLength: 1, maxLength: settings.REFERENCE_MAX_CHARS }, description: "Follow-up actions for the parent. Default: none." },
    }, ["summary"]),
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: runHandback,
  };
}

export { evaluateHandback, handbackView, readHandbackReport, runHandback, stringArrayArgument, subagentHandbackTool };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
