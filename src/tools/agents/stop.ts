// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie zatrzymania agenta w tle.
// Odpowiedzialność: moduł obsługuje narzędzie AgentStop, które zatrzymuje wskazanego agenta w tle
// przez zapis znacznika zatrzymania, krótko oczekuje na zakończenie procesu, a po upływie czasu
// łaski wysyła sygnał zakończenia; agent już w stanie końcowym z martwym procesem zwracany jest bez
// zmian.
// Zależności: moduł korzysta z opisu agenta, funkcji pomocniczych i bramki uprawnień podsystemu,
// z procedury zatrzymania procesu oraz z magazynu stanu i widoków agentów.

import type { ToolContext, ToolResult } from "../tool.ts";
import { agentDescription } from "./describe.ts";
import { agentNumber, requirePermission, runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { stopAgent } from "./runner.ts";
import { QUEUED_STATES, WORKING_STATES, isoNow, processAlive } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import { URIS, agentView } from "./views.ts";
import type { ResultLink } from "./views.ts";

/**
 * Zatrzymuje wskazanego agenta i zwraca jego aktualny wpis. Agent w stanie końcowym, którego proces
 * już nie żyje, zwracany jest bez zmian. Agent oczekujący w kolejce nie ma procesu, więc jest
 * oznaczany jako zatrzymany i nie zostanie uruchomiony. W pozostałych przypadkach wykonywana jest
 * procedura zatrzymania procesu w tle.
 *
 * @param runtime Środowisko wykonania narzędzi agentów z ustawieniami i magazynem stanu.
 * @param number Numer agenta w bieżącej sesji.
 * @param context Kontekst wywołania narzędzia z zegarem.
 * @returns Aktualny wpis agenta po próbie zatrzymania.
 */
async function stopRecord(runtime: AgentsRuntime, number: number, context: ToolContext): Promise<AgentRecord> {
  const { store, settings } = runtime;
  const record = store.load(number, context.clock.now());
  if (QUEUED_STATES.includes(record.state)) {
    store.discardPending(number);
    const stopped: AgentRecord = { ...record, state: "stopped", endedAt: isoNow(context.clock.now()) };
    store.save(record.remoteState !== undefined ? { ...stopped, remoteState: { ...record.remoteState, stage: "stopped", updatedAt: isoNow(context.clock.now()) } } : stopped);
    return store.load(number, context.clock.now());
  }
  if (!WORKING_STATES.includes(record.state) && !processAlive(record.runnerPid)) return record;
  await stopAgent(store, record, settings, context.clock);
  return store.load(number, context.clock.now());
}

/**
 * Buduje odnośniki wyniku zatrzymania: stan agenta oraz wynik częściowy, gdy plik wyniku istnieje.
 *
 * @param runtime Środowisko wykonania narzędzi agentów z magazynem stanu.
 * @param number Numer agenta w bieżącej sesji.
 * @returns Lista odnośników do stanu agenta oraz do pliku wyniku częściowego, jeśli istnieje.
 */
function stopLinks(runtime: AgentsRuntime, number: number): ResultLink[] {
  const links: ResultLink[] = [{ uri: URIS.status(number), description: "State of agent #" + String(number), mime: "text/markdown", name: "agent-" + String(number) + "-status" }];
  if (runtime.store.hasResultFile(number)) links.push({ uri: URIS.result(number), description: "Partial result of agent #" + String(number), mime: "text/plain", name: "agent-" + String(number) + "-result" });
  return links;
}

/**
 * Wykonuje narzędzie AgentStop: odczytuje numer agenta z wejścia, sprawdza uprawnienie zapisu do
 * katalogu agenta, zatrzymuje agenta i zwraca jego opis wraz z widokiem i odnośnikami wyniku.
 *
 * @param input Wejście narzędzia zawierające numer agenta.
 * @param context Kontekst wywołania narzędzia ze środowiskiem, zegarem i bramką uprawnień.
 * @returns Wynik narzędzia z widokiem agenta, danymi strukturalnymi i opisem tekstowym.
 * @throws Błąd uprawnienia, gdy bramka nie zezwoli na zatrzymanie agenta, oraz błąd wyszukania, gdy agent nie istnieje w sesji.
 */
async function runStop(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const { settings, store } = runtime;
  const number = agentNumber(input, settings);
  store.load(number, context.clock.now());
  await requirePermission(context, "AgentStop", "write", input, store.agentDir(number));
  const record = await stopRecord(runtime, number, context);
  const nowMs = context.clock.now();
  const text = agentDescription(record, store, settings, nowMs, { withResult: false });
  return { view: agentView(record, settings, nowMs), data: { agent: record, links: stopLinks(runtime, number) }, text };
}

export { runStop, stopLinks, stopRecord };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
