// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: common (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi zależności i funkcje współdzielone narzędzi programu
//   agents: składanie zależności wywołania, kontrolę zgody, rozpoznawanie wskazanych agentów,
//   wspólne definicje schematu wejścia, rzutowanie wpisu na widok oraz budowę wyniku tury.
// Zależności: klasa błędu i typy rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `report`, `review/handback`, `settings`, `store` i `turn`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, SideEffects, ToolContext, ToolResult } from "../core/index.ts";
import { agentReport, checkResultSchema } from "./report.ts";
import { readHandback } from "./review/handback.ts";
import { readAgentsSettings } from "./settings.ts";
import type { AgentsSettings } from "./settings.ts";
import { AgentStore } from "./store.ts";
import type { AgentRecord } from "./store.ts";
import type { AgentsRuntime } from "./turn.ts";

/** Interfejs programu tasks używany do przypisania zadań agentowi; podłącza go integrator pod nazwą `tasks`. */
interface TasksService {
  update(change: { taskId: string; owner?: string; status?: string }): Promise<unknown> | unknown;
}

/** Interfejs programu git używany do punktu kontrolnego; podłącza go integrator pod nazwą `git`. */
interface GitService {
  checkpoint(request: { directory: string; label: string }): Promise<{ id: string }> | { id: string };
}

/** Pula równoległości rdzenia dla zadań prowadzących tury agentów; nie zajmuje limitu wspólnego pozostałych narzędzi. */
const AGENT_POOL = "agent";

/** Właściwość schematu: numer agenta w sesji, z wyniku uruchomienia albo z wykazu. */
const NUMBER_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Numer agenta w tej sesji z wyniku uruchomienia albo wykazu. Domyślnie brak (wymagany, gdy pominięto pozostałe wskazania agenta)." };
/** Właściwość schematu: identyfikator zadania w tle (work-N), który wskazuje agenta, gdy jego numer nie jest jeszcze znany. */
const WORK_ID_PROPERTY: JsonSchemaProperty = {
  type: "string",
  pattern: "^work-[0-9]+$",
  description: "Identyfikator zadania w tle z potwierdzenia AgentStart albo AgentSend; wskazuje agenta, gdy jego numer nie jest jeszcze znany. Domyślnie brak.",
};
/** Właściwość schematu: lista numerów agentów (od 1 do 50 pozycji) obsługiwanych jednym wywołaniem. */
const NUMBERS_PROPERTY: JsonSchemaProperty = { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1, maxItems: 50, description: "Numery wielu agentów obsługiwanych jednym wywołaniem. Domyślnie brak." };

/** Zależności wywołania; ustawienia Operatora są czytane dopiero przy pierwszym użyciu. */
/**
 * Składa zależności wywołania narzędzia programu agents: kontekst, magazyn agentów sesji oraz
 * ustawienia Operatora odczytywane leniwie przy pierwszym użyciu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Zestaw zależności wywołania z leniwie wczytywanymi ustawieniami.
 */
function runtimeOf(context: ToolContext): AgentsRuntime {
  let settings: AgentsSettings | undefined;
  return {
    context,
    store: new AgentStore(context.session),
    get settings(): AgentsSettings {
      settings ??= readAgentsSettings(context.env);
      return settings;
    },
  };
}

/** Usługa innego programu albo `null`, gdy integrator jej nie podłączył. */
function optionalService<T>(context: ToolContext, name: string): T | null {
  try {
    return context.service<T>(name);
  } catch {
    return null;
  }
}

/**
 * Wymusza zgodę na wywołanie narzędzia dla wskazanego celu i rodzaju efektów ubocznych.
 *
 * @param context Kontekst wywołania narzędzia, przez który pytany jest system zgody.
 * @param sideEffects Rodzaj efektów ubocznych deklarowany dla wywołania.
 * @param input Parametry wywołania przekazywane do oceny zgody.
 * @param target Opis celu wywołania prezentowany w decyzji zgody.
 * @returns Obietnica spełniana, gdy zgoda została udzielona.
 * @throws ToolError, gdy zgoda nie została udzielona.
 */
async function requirePermission(context: ToolContext, sideEffects: SideEffects, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: context.call.tool, sideEffects, input, target });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na wywołanie " + context.call.tool + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

/**
 * Wyszukuje wpis agenta, którego turę prowadziło zadanie w tle o podanym identyfikatorze.
 *
 * @param runtime Zależności wywołania, w tym magazyn agentów.
 * @param workId Identyfikator zadania w tle prowadzącego turę agenta.
 * @returns Wpis agenta powiązany z zadaniem.
 * @throws ToolError, gdy żadnego agenta sesji nie powiązano z zadaniem.
 */
function recordByWork(runtime: AgentsRuntime, workId: string): AgentRecord {
  const record = runtime.store.byWork(workId);
  if (record === null) throw new ToolError("not_found", "Zadanie " + workId + " nie prowadzi agenta tej sesji.", "Numery agentów podaje AgentList.");
  return record;
}

/** Podpowiedź braku wskazania agenta: wymienia wyłącznie parametry przyjmowane przez wywołane narzędzie. */
const INDICATION_HINTS: Readonly<Record<string, string>> = {
  AgentStop: "Podaj number, numbers, work_id albo all.",
  AgentSend: "Podaj number, numbers albo work_id.",
};
const SINGLE_INDICATION_HINT = "Podaj number albo work_id.";

/** Agenci wskazani przez `number`, `numbers`, `work_id` albo `all`; wskazania podane razem sumują się, brak wskazania jest błędem. */
function resolveAgents(runtime: AgentsRuntime, input: Record<string, unknown>): AgentRecord[] {
  const numbers = new Set<number>();
  if (typeof input["number"] === "number") numbers.add(input["number"]);
  if (Array.isArray(input["numbers"])) for (const item of input["numbers"]) numbers.add(Number(item));
  if (typeof input["work_id"] === "string") numbers.add(recordByWork(runtime, input["work_id"]).number);
  if (input["all"] === true) for (const record of runtime.store.all()) if (record.state === "working") numbers.add(record.number);
  if (numbers.size === 0 && input["all"] !== true) throw new ToolError("invalid_argument", "Brak wskazania agenta.", INDICATION_HINTS[runtime.context.call.tool] ?? SINGLE_INDICATION_HINT);
  return [...numbers].sort((left, right) => left - right).map((number) => runtime.store.load(number));
}

/**
 * Rozpoznaje dokładnie jednego agenta wskazanego w parametrach wywołania.
 *
 * @param runtime Zależności wywołania, w tym magazyn agentów.
 * @param input Parametry wywołania zawierające wskazania agenta.
 * @returns Jedyny wskazany wpis agenta.
 * @throws ToolError, gdy wskazań brak albo wskazują różnych agentów.
 */
function resolveAgent(runtime: AgentsRuntime, input: Record<string, unknown>): AgentRecord {
  const records = resolveAgents(runtime, input);
  const first = records[0];
  if (first === undefined || records.length !== 1) throw new ToolError("invalid_argument", "Wskazania number i work_id dotyczą różnych agentów.", "Podaj jedno wskazanie.");
  return first;
}

/** Dane agenta dla Code CLI i innych programów. */
interface AgentView {
  number: number;
  state: string;
  type: string;
  model: string;
  description: string;
  directory: string;
  branch: string;
  writeScope: string[];
  costUsd: number;
  turns: number;
  startedAt: number;
  endedAt: number | null;
  resultPath: string;
  error: string;
}

/**
 * Rzutuje wpis agenta na widok udostępniany Code CLI i innym programom.
 *
 * @param record Wpis agenta w magazynie sesji.
 * @returns Widok agenta zawierający pola przeznaczone do prezentacji i integracji.
 */
function agentView(record: AgentRecord): AgentView {
  return {
    number: record.number,
    state: record.state,
    type: record.type,
    model: record.model,
    description: record.description,
    directory: record.directory,
    branch: record.branch,
    writeScope: record.writeScope,
    costUsd: record.costUsd,
    turns: record.turns,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    resultPath: record.resultPath,
    error: record.error,
  };
}

/** Wynik zakończonej tury: zwięzły raport, kontrola `result_schema` i dane strukturalne. */
function turnResult(runtime: AgentsRuntime, record: AgentRecord, note = "", summaryChars = runtime.settings.summaryChars): ToolResult {
  const resultText = runtime.store.readResult(record.number);
  let text = agentReport(record, resultText, runtime.context.clock.now(), { summaryChars, note });
  const data: { agent: AgentView; structured?: unknown } = { agent: agentView(record) };
  let isError = record.state === "failed";
  if (record.resultSchema !== null && record.state === "finished") {
    const verdict = checkResultSchema(record.resultSchema, resultText);
    const returned = readHandback(runtime.context, record.number)?.accepted ?? null;
    if (returned !== null) data.structured = returned.result;
    else if (verdict.problem === "") data.structured = verdict.value;
    else {
      isError = true;
      text += "\nwynik niezgodny z result_schema: " + verdict.problem;
    }
  }
  return isError ? { text, data, isError } : { text, data };
}

export { AGENT_POOL, NUMBERS_PROPERTY, NUMBER_PROPERTY, WORK_ID_PROPERTY, agentView, optionalService, requirePermission, resolveAgent, resolveAgents, runtimeOf, turnResult };
export type { AgentView, GitService, TasksService };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
