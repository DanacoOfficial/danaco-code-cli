// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/agents/listing.ts
// Responsibility:   Moduł listing.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/agents/listing — wykaz agentów magazynu Code CLI.
 *
 * Odpowiedzialność: moduł uzupełnia wyniki narzędzi AgentList i AgentResult o agentów magazynu Code
 * CLI identyfikowanych numerami z przedrostkiem `sub-`.
 *
 * Zależności: moduł korzysta z konfiguracji Code CLI, z modułów agentów (środowisko uruchomieniowe,
 * program uruchamiający, wynik) oraz z modułu `children`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { runtimeOf } from "../../agents/common.ts";
import { followToEnd } from "../../agents/launcher.ts";
import { runResultTool } from "../../agents/result.ts";
import type { ToolContext, ToolResult } from "../../tool.ts";
import type { DeliveryEvent } from "../../native/core/index.ts";
import { LABEL, childEntries } from "./children.ts";

const LIST_TOOL = "AgentList";
const RESULT_TOOL = "AgentResult";
const CHILD_NUMBER = new RegExp("^" + LABEL + "([1-9][0-9]*)$");

/**
 * Buduje sekcję tekstową z wykazem dzieci narzędzia Agent i członków zespołu.
 *
 * @param env Źródło zmiennych środowiskowych z konfiguracją agentów.
 * @param sessionId Identyfikator sesji, której dzieci są wykazywane.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Sekcja tekstowa albo napis pusty, gdy sesja nie ma dzieci.
 */
function childrenSection(env: EnvSource, sessionId: string, nowMs: number): string {
  const entries = childEntries(env, sessionId, nowMs);
  if (entries.length === 0) return "";
  const lines = entries.map((entry) => [entry.number, entry.state, entry.type, entry.model, entry.task].filter((part) => part !== "").join(" · "));
  return ["Agenci narzędzia Agent i zespołu (wynik: AgentResult z numerem sub-N):", ...lines].join("\n");
}

/**
 * Uzupełnia wynik narzędzia AgentList o sekcję z dziećmi narzędzia Agent. Zdarzenia inne niż
 * poprawny wynik tego narzędzia są zwracane bez zmian.
 *
 * @param event Zdarzenie doręczenia.
 * @param env Źródło zmiennych środowiskowych z konfiguracją agentów.
 * @param sessionId Identyfikator sesji.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Zdarzenie z dołączoną sekcją albo zdarzenie wejściowe.
 */
function withChildAgents(event: DeliveryEvent, env: EnvSource, sessionId: string, nowMs: number): DeliveryEvent {
  if (event.type !== "result" || event.tool !== LIST_TOOL || event.isError) return event;
  const section = childrenSection(env, sessionId, nowMs);
  return section === "" ? event : { ...event, text: event.text + "\n\n" + section };
}

function childNumber(tool: string, input: Record<string, unknown>): number | undefined {
  if (tool !== RESULT_TOOL || typeof input["number"] !== "string") return undefined;
  const match = CHILD_NUMBER.exec(input["number"]);
  return match === null ? undefined : Number(match[1]);
}

/** Czy wywołanie AgentResult dotyczy agenta magazynu Code CLI, a nie rdzenia natywnego. */
function isChildCall(tool: string, input: Record<string, unknown>): boolean {
  return childNumber(tool, input) !== undefined;
}

/** Bez oczekiwania; `undefined` dla agentów natywnych. */
function childResult(tool: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> | undefined {
  const number = childNumber(tool, input);
  if (number === undefined) return undefined;
  return runResultTool({ number, wait_s: 0, full: input["full"] === true }, context);
}

/** Czeka na koniec pracy agenta narzędzia Agent i zwraca jego wynik w kształcie AgentResult. */
async function followChild(number: number, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  await followToEnd(runtime, runtime.store.load(number, context.clock.now()), "agent", context, context.signal);
  return runResultTool({ number, wait_s: 0 }, context);
}

export { LABEL as CHILD_LABEL, childResult, childrenSection, followChild, isChildCall, withChildAgents };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
