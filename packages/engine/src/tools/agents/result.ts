// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/result.ts
// Responsibility:   moduł obsługuje narzędzie AgentResult, które zwraca stan i wynik wskazanego agenta sesji z opcjonalnym oczekiwaniem na koniec tury, emitując postęp, a następnie wynik skrócony albo pełny, dane strukturalne oraz odnośniki do pliku wyniku, stanu i katalogu agenta.
// Dependencies:     moduł korzysta z funkcji uśpienia modułu współdzielonego, z opisu agenta, z funkcji pomocniczych i środowiska wykonania podsystemu, z magazynu stanu oraz z widoków i odnośników agentów.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { sleep } from "@danaco-code-cli/shared/index.ts";
import type { ToolContext, ToolResult } from "../tool.ts";
import { agentDescription, resultClock } from "./describe.ts";
import { agentNumber, booleanArgument, numberArgument, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { WORKING_STATES, duration, truncate } from "./store.ts";
import { promoteQueued } from "./remote-queue.ts";
import { spawnQueuedRunner } from "./runner.ts";
import type { AgentRecord, AgentState } from "./store.ts";
import { URIS, directoryLink, resultView, waitProgress } from "./views.ts";
import type { ResultLink } from "./views.ts";

/** Strukturalny wynik narzędzia AgentResult: numer, stan, typ, model, opis, czas pracy, koszt, ścieżka wyniku, komunikat i odnośniki. */
interface AgentResultData {
  number: number;
  state: AgentState;
  type: string;
  model: string;
  description: string;
  duration: string;
  costUsd: number;
  resultPath: string | null;
  message: string;
  links: ResultLink[];
}

/**
 * Składa strukturalny wynik narzędzia AgentResult z wpisu agenta, opisu tekstowego i środowiska
 * wykonania, dołączając ścieżkę pliku wyniku oraz odnośniki wyniku.
 *
 * @param record Wpis agenta.
 * @param text Opis tekstowy agenta.
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Strukturalny wynik narzędzia AgentResult.
 */
function resultData(record: AgentRecord, text: string, runtime: AgentsRuntime, nowMs: number): AgentResultData {
  const { store, settings } = runtime;
  return {
    number: record.number, state: record.state, type: record.type, model: settings.MODEL_LABEL, description: record.description,
    duration: duration(record, nowMs), costUsd: record.totalCostUsd,
    resultPath: store.hasResultFile(record.number) ? store.resultPath(record.number) : null, message: text, links: resultLinks(record, runtime),
  };
}

/**
 * Buduje odnośniki wyniku: pełny plik wyniku, gdy istnieje, stan agenta oraz katalog agenta przy
 * stanie błędu.
 *
 * @param record Wpis agenta.
 * @param runtime Środowisko wykonania narzędzi agentów z magazynem stanu.
 * @returns Lista odnośników wyniku agenta.
 */
function resultLinks(record: AgentRecord, runtime: AgentsRuntime): ResultLink[] {
  const links: ResultLink[] = [];
  if (runtime.store.hasResultFile(record.number)) links.push({ uri: URIS.result(record.number), description: "full wynik.txt", mime: "text/plain", name: "agent-" + String(record.number) + "-result" });
  links.push({ uri: URIS.status(record.number), description: "state of agent " + String(record.number), mime: "text/markdown", name: "agent-" + String(record.number) + "-status" });
  if (record.state === "error") links.push(directoryLink(runtime.store, record.number, "agent directory: logs", "agent-" + String(record.number) + "-dir"));
  return links;
}

/**
 * Zwraca funkcję budującą jednowierszowy opis postępu agenta z typem, stanem, czasem pracy i ostatnim
 * krokiem. Wpis agenta jest odświeżany nie częściej niż co okres odświeżania z ustawień.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param number Numer agenta w bieżącej sesji.
 * @param context Kontekst wywołania narzędzia z zegarem.
 * @returns Funkcja zwracająca aktualny opis postępu agenta.
 */
function progressMessage(runtime: AgentsRuntime, number: number, context: ToolContext): () => string {
  const { store, settings } = runtime;
  let cachedAt: number | null = null;
  let cached: AgentRecord | null = null;
  return () => {
    const now = context.clock.monotonicNow();
    if (cachedAt === null || now - cachedAt >= settings.RESULT_REFRESH_S * 1000) {
      cached = store.peek(number);
      cachedAt = now;
    }
    const clock = cached === null ? "-" : resultClock(duration(cached, context.clock.now()));
    const step = truncate(cached?.lastStep ?? "", settings.RESULT_STEP_MAX) || "-";
    return "agent " + String(number) + " (" + (cached?.type || "-") + ") · " + (cached?.state ?? "-") + " · " + clock + " · last step: " + step;
  };
}

/**
 * Oczekuje przez zadany czas na koniec tury agenta, emitując postęp w regularnych odstępach, i
 * zwraca aktualny wpis agenta.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param number Numer agenta w bieżącej sesji.
 * @param waitS Maksymalny czas oczekiwania w sekundach; wartość niedodatnia zwraca wpis bez oczekiwania.
 * @param context Kontekst wywołania narzędzia z zegarem, emisją postępu i sygnałem anulowania.
 * @returns Aktualny wpis agenta po oczekiwaniu.
 */
async function waitForTurn(runtime: AgentsRuntime, number: number, waitS: number, context: ToolContext): Promise<AgentRecord> {
  const { store, settings } = runtime;
  let record = store.load(number, context.clock.now());
  if (waitS <= 0) return record;
  const message = progressMessage(runtime, number, context);
  const begin = context.clock.monotonicNow();
  const deadline = begin + waitS * 1000;
  while ((WORKING_STATES.includes(record.state) || store.hasPendingMessage(number)) && context.clock.monotonicNow() < deadline) {
    context.emit(waitProgress((context.clock.monotonicNow() - begin) / 1000, waitS, message()));
    await sleep(Math.min(settings.RESULT_POLL_MS, deadline - context.clock.monotonicNow()), context.clock, context.signal);
    if (record.state === "queued") promoteQueued(store, settings, context.clock.now(), spawnQueuedRunner);
    record = store.load(number, context.clock.now());
  }
  return record;
}

/** Wewnętrzny wynik odczytu: wpis agenta, opis tekstowy i dane strukturalne, używany także przez tryb śledzenia narzędzia AgentStart. */
interface ResultOutcome {
  record: AgentRecord;
  text: string;
  data: AgentResultData;
}

/**
 * Realizuje logikę narzędzia AgentResult: odczytuje numer agenta i czas oczekiwania, oczekuje na
 * koniec tury i składa wewnętrzny wynik odczytu. Górne ograniczenie czasu oczekiwania pozwala trybowi
 * śledzenia oczekiwać dłużej niż podstawowy limit.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param input Obiekt wejścia z numerem agenta oraz parametrami oczekiwania i objętości wyniku.
 * @param context Kontekst wywołania narzędzia.
 * @param waitCap Opcjonalne górne ograniczenie czasu oczekiwania w sekundach.
 * @returns Wewnętrzny wynik odczytu agenta.
 */
async function runResult(runtime: AgentsRuntime, input: Record<string, unknown>, context: ToolContext, waitCap?: number): Promise<ResultOutcome> {
  const { store, settings } = runtime;
  const number = agentNumber(input, settings);
  const waitS = Math.min(numberArgument(input, "wait_s", 0, 0, settings.RESULT_WAIT_MAX_S), waitCap ?? settings.WAIT_MAX_S);
  const full = booleanArgument(input, "full", false) === true;
  const record = await waitForTurn(runtime, number, waitS, context);
  const nowMs = context.clock.now();
  const text = agentDescription(record, store, settings, nowMs, { withResult: true, full });
  return { record, text, data: resultData(record, text, runtime, nowMs) };
}

/**
 * Wykonuje narzędzie AgentResult: buduje środowisko wykonania, realizuje logikę odczytu i zwraca
 * wynik z widokiem, danymi strukturalnymi oraz opisem tekstowym.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z widokiem wyniku agenta, danymi strukturalnymi i opisem tekstowym.
 */
async function runResultTool(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const outcome = await runResult(runtime, input, context);
  return { view: resultView(outcome.record, runtime.settings, context.clock.now(), outcome.data.resultPath), data: outcome.data, text: outcome.text };
}

export { progressMessage, resultData, resultLinks, runResult, runResultTool, waitForTurn };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
export type { AgentResultData, ResultOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
