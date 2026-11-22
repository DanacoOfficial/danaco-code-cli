// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: stop (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentStop, które zatrzymuje wskazanych agentów:
//   unieważnia wiadomości w kolejce, kończy bieżącą turę, zachowuje sesję agenta do wznowienia
//   oraz podaje stan końcowy i zmiany niezapisane w rewizji wraz z punktem kontrolnym.
// Zależności: funkcje `defineTool` i `killTree` oraz typy rdzenia narzędzi natywnych, a także
//   funkcje i typy modułów `common`, `report`, `store`, `turn` i `workspace`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineTool, killTree } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { NUMBERS_PROPERTY, NUMBER_PROPERTY, WORK_ID_PROPERTY, agentView, optionalService, requirePermission, resolveAgents, runtimeOf } from "./common.ts";
import type { AgentView, GitService } from "./common.ts";
import { headline, oneLine } from "./report.ts";
import { processAlive } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import { invalidateQueued, queueSettled, stopCurrentTurn } from "./turn.ts";
import type { AgentsRuntime } from "./turn.ts";
import { uncommittedLine, workspaceChanges } from "./workspace.ts";

/** Wejście zatrzymania agentów. */
interface StopInput extends Record<string, unknown> {
  number?: number;
  numbers?: number[];
  work_id?: string;
  all?: boolean;
}

/** Kończy grupę procesu tury prowadzonej przez inny proces Code CLI. */
function terminateForeignTurn(runtime: AgentsRuntime, record: AgentRecord): void {
  const work = record.currentWork === null ? undefined : runtime.context.work.get(record.currentWork);
  for (const pid of work?.pids ?? []) {
    if (processAlive(pid)) killTree(pid, "SIGTERM");
  }
}

/** Punkt kontrolny zmian niezapisanych w rewizji; brak usługi `git` daje notę. */
async function checkpointLine(context: ToolContext, record: AgentRecord): Promise<string> {
  const service = optionalService<GitService>(context, "git");
  if (service === null) return "punkt kontrolny pominięty: brak usługi git";
  try {
    const made = await service.checkpoint({ directory: record.directory, label: "agent-" + String(record.number) + "-stop" });
    return "punkt kontrolny: " + made.id;
  } catch (failure) {
    return "punkt kontrolny nieutworzony: " + oneLine(failure instanceof Error ? failure.message : String(failure), 120);
  }
}

/**
 * Zatrzymuje jednego agenta: unieważnia wiadomości w kolejce, kończy bieżącą turę i po jej
 * rozliczeniu podaje stan oraz zmiany niezapisane w rewizji. Agent niepracujący zwraca stan bez zmian.
 */
async function stopAgent(runtime: AgentsRuntime, record: AgentRecord): Promise<{ text: string; view: AgentView }> {
  const { context, store } = runtime;
  const wasWorking = record.state === "working";
  if (wasWorking) {
    invalidateQueued(runtime, record);
    if (!stopCurrentTurn(runtime, record, "zatrzymano przez AgentStop")) terminateForeignTurn(runtime, record);
    await queueSettled(store, record.number);
  }
  let current = store.load(record.number);
  if (wasWorking && current.state === "working") {
    current = { ...current, state: "stopped", error: "zatrzymano przez AgentStop", currentWork: null, endedAt: context.clock.now(), updatedAt: context.clock.now() };
    store.save(current);
  }
  const lines = [headline(current, context.clock.now()) + (wasWorking ? "" : " | bez zmiany stanu")];
  const changes = wasWorking ? await workspaceChanges(context, current) : null;
  const dirty = changes === null ? "" : uncommittedLine(changes);
  if (dirty !== "") lines.push(dirty, await checkpointLine(context, current));
  if (current.branch !== "") lines.push("worktree: " + current.directory + " (gałąź " + current.branch + ")");
  if (wasWorking) context.audit({ event: "agent_stop", agent: current.number });
  return { text: lines.join("\n"), view: agentView(current) };
}

/**
 * Realizuje wywołanie narzędzia AgentStop: rozpoznaje wskazanych agentów, wymusza zgodę i zatrzymuje
 * ich równolegle, zwracając zbiorczy opis stanów końcowych oraz dane strukturalne.
 *
 * @param input Parametry wywołania wskazujące agentów do zatrzymania.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik narzędzia z tekstem zbiorczym i danymi strukturalnymi zatrzymanych agentów.
 * @throws ToolError, gdy zgoda nie została udzielona.
 */
async function runStop(input: StopInput, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const records = resolveAgents(runtime, input);
  if (records.length === 0) return { text: "Brak pracujących agentów.", data: { agents: [] } };
  await requirePermission(context, "exec", input, records.map((record) => "#" + String(record.number)).join(", "));
  const outcomes = await Promise.all(records.map((record) => stopAgent(runtime, record)));
  return { text: outcomes.map((outcome) => outcome.text).join("\n"), data: { agents: outcomes.map((outcome) => outcome.view) } };
}

const STOP_DESCRIPTION =
  "Zatrzymuje agenta w tle tej sesji: kończy proces agenta i zachowuje jego sesję do wznowienia.\n\n" +
  "# Instrukcje\n" +
  "- Należy użyć, gdy praca agenta jest zbędna, wykracza poza zadanie albo przekracza budżet.\n" +
  "- Zatrzymanego agenta wznawia AgentSend; ponowne zatrzymanie zwraca ten sam stan.\n" +
  "- numbers zatrzymuje wielu agentów, all równe true wszystkich pracujących.\n" +
  "- Wynik podaje stan agenta oraz pliki zmienione i niezapisane w rewizji; dla takich zmian powstaje punkt kontrolny.\n\n" +
  "NIE należy zatrzymywać agenta, aby odczytać wynik; wynik nadchodzi sam, a ponowny odczyt daje AgentResult.\n\n" +
  "Przykład: number 3.";

/**
 * Definicja narzędzia AgentStop, które zatrzymuje agenta w tle.
 */
const agentStop = defineTool<StopInput>({
  name: "AgentStop",
  title: "Zatrzymanie agenta w tle",
  description: STOP_DESCRIPTION,
  sideEffects: "exec",
  control: true,
  annotations: { destructiveHint: false, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: {
      number: NUMBER_PROPERTY,
      numbers: NUMBERS_PROPERTY,
      work_id: WORK_ID_PROPERTY,
      all: { type: "boolean", description: "Zatrzymuje wszystkich pracujących agentów tej sesji. Domyślnie false." },
    },
    additionalProperties: false,
  },
  run: runStop,
});

export { agentStop, stopAgent };
export type { StopInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
