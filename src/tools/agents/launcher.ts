// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: launcher wiążący port uruchamiania agentów z podsystemem agentów w tle.
// Odpowiedzialność: moduł realizuje port launchera agentów: tryb w tle uruchamia proces agenta i
// zwraca jego numer, a tryb synchroniczny śledzi agenta do stanu końcowego i zwraca wynik według
// struktury ukończenia.
// Zależności: moduł korzysta z konwersji błędu modułu współdzielonego, z typu kontekstu narzędzia, ze
// środowiska wykonania podsystemu, z uruchamiania i normalizacji zakresu zapisu, z odczytu wyniku,
// procedury zatrzymania, magazynu stanu oraz z typów specyfikacji i typów współdzielonych agentów.

import { toError } from "../../shared/index.ts";
import type { ToolContext } from "../tool.ts";
import { runtimeOf } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { launch, normalizeScope } from "./start.ts";
import type { StartParameters } from "./start.ts";
import { runResult } from "./result.ts";
import { stopRecord } from "./stop.ts";
import { FINAL_STATES, LIVE_STATES } from "./store.ts";
import type { AgentRecord, AgentState } from "./store.ts";
import type { AgentSpec } from "../../agents/types.ts";
import type {
  AgentAccounting,
  AgentChildKind,
  AgentCompletion,
  AgentFinalStatus,
  AgentLauncher,
  AgentToolInput,
} from "../../agents/shared-types.ts";

/** Role, które domyślnie pracują we własnym drzewie roboczym. */
const WORKTREE_ROLES: readonly string[] = ["executor", "debugger"];
/** Nazwy znanych ról zespołu. */
const KNOWN_ROLES: readonly string[] = ["researcher", "executor", "controller", "debugger"];

/**
 * Rozstrzyga typ agenta: zwraca typ wskazany w wejściu, gdy należy do listy dozwolonych, albo typ
 * domyślny.
 *
 * @param subagentType Typ subagenta z wejścia albo wartość niezdefiniowana.
 * @param types Lista dozwolonych typów.
 * @param fallback Typ domyślny zwracany przy braku dopasowania.
 * @returns Rozstrzygnięty typ agenta.
 */
function resolveType(subagentType: string | undefined, types: readonly string[], fallback: string): string {
  return subagentType !== undefined && types.includes(subagentType) ? subagentType : fallback;
}

/**
 * Rozstrzyga rolę agenta: zwraca nazwę roli, gdy typ subagenta jest znaną rolą, albo napis pusty.
 *
 * @param subagentType Typ subagenta z wejścia albo wartość niezdefiniowana.
 * @returns Nazwa znanej roli albo napis pusty.
 */
function resolveRole(subagentType: string | undefined): string {
  return subagentType !== undefined && KNOWN_ROLES.includes(subagentType) ? subagentType : "";
}

/**
 * Normalizuje kod modelu: wartość oznaczającą dziedziczenie zamienia na napis pusty.
 *
 * @param modelCode Kod modelu ze specyfikacji agenta.
 * @returns Kod modelu albo napis pusty dla wartości oznaczającej dziedziczenie.
 */
function cleanModel(modelCode: string): string {
  return modelCode === "inherit" ? "" : modelCode;
}

/** Odwzorowuje specyfikację i wejście narzędzia Agent na parametry uruchomienia agenta w tle. */
function toStartParameters(spec: AgentSpec, input: AgentToolInput, runtime: AgentsRuntime, cwd: string): StartParameters {
  const directory = input.cwd !== undefined && input.cwd.length > 0 ? input.cwd : cwd;
  const role = resolveRole(input.subagentType);
  return {
    task: spec.prompt,
    description: input.description ?? "",
    type: resolveType(input.subagentType, runtime.settings.TYPES, runtime.settings.DEFAULT_TYPE),
    notify: runtime.settings.NOTIFY_DEFAULT,
    role,
    model: cleanModel(spec.modelCode),
    effort: spec.effort ?? "",
    directory,
    maxTurns: input.maxTurns ?? 0,
    budgetUsd: spec.budget?.costUsd ?? 0,
    writeScope: normalizeScope(input.writeScope, directory, runtime.settings, runtime.env),
    worktree: input.isolation !== "remote" && (input.isolation === "worktree" || WORKTREE_ROLES.includes(role)),
    remote: input.isolation === "remote",
    ...(spec.cacheTtl !== undefined && { cacheTtl: spec.cacheTtl }),
  };
}

/**
 * Odwzorowuje stan agenta na końcowy status uruchomienia: stan błędu na niepowodzenie, stan
 * zatrzymania na zatrzymanie, a pozostałe stany na ukończenie.
 *
 * @param state Stan agenta.
 * @returns Końcowy status uruchomienia.
 */
function finalStatus(state: AgentState): AgentFinalStatus {
  if (state === "error") return "failed";
  if (state === "stopped") return "stopped";
  return "completed";
}

/**
 * Buduje rozliczenie na podstawie wpisu agenta, przenosząc łączny koszt; pozostałe składniki
 * zużycia pozostają zerowe.
 *
 * @param record Wpis agenta.
 * @returns Rozliczenie agenta z łącznym kosztem.
 */
function recordAccounting(record: AgentRecord): AgentAccounting {
  return {
    spent: { tokens: 0, costUsd: record.totalCostUsd, toolCalls: 0, wallclockSeconds: 0 },
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 },
    toolStats: [],
  };
}

/**
 * Składa strukturę ukończenia agenta z wpisu, opisu tekstowego i rodzaju dziecka, dołączając
 * ścieżkę drzewa roboczego oraz opis błędu, gdy występują.
 *
 * @param record Wpis agenta.
 * @param text Opis tekstowy wyniku agenta.
 * @param childKind Rodzaj dziecka.
 * @returns Struktura ukończenia agenta.
 */
function toCompletion(record: AgentRecord, text: string, childKind: AgentChildKind): AgentCompletion {
  const completion: AgentCompletion = {
    status: finalStatus(record.state),
    childKind,
    text,
    accounting: recordAccounting(record),
    canContinueAgent: FINAL_STATES.includes(record.state),
  };
  if (record.worktree && record.workingDirectory.length > 0) completion.worktreePath = record.workingDirectory;
  if (record.state === "error" && record.error.length > 0) completion.error = record.error;
  return completion;
}

/**
 * Śledzi agenta aż do stanu końcowego, odczytując wynik w regularnych krokach. Anulowanie przez
 * sygnał zatrzymuje agenta i zwraca strukturę ukończenia stanu zatrzymania.
 *
 * @param runtime Środowisko wykonania narzędzi agentów.
 * @param start Początkowy wpis agenta.
 * @param childKind Rodzaj dziecka.
 * @param inner Kontekst wywołania narzędzia z połączonym sygnałem anulowania.
 * @param signal Sygnał anulowania śledzenia.
 * @returns Struktura ukończenia agenta w stanie końcowym albo zatrzymania.
 */
async function followToEnd(runtime: AgentsRuntime, start: AgentRecord, childKind: AgentChildKind, inner: ToolContext, signal: AbortSignal): Promise<AgentCompletion> {
  const step = runtime.settings.FOLLOW_STEP_S;
  let current = start;
  let text = "";
  while (LIVE_STATES.includes(current.state)) {
    if (signal.aborted) return toCompletion(await stopRecord(runtime, current.number, inner), text || "Synchronous agent was stopped.", childKind);
    try {
      const outcome = await runResult(runtime, { number: current.number, wait_s: step }, inner, step);
      current = outcome.record;
      text = outcome.text;
    } catch (failure) {
      if (signal.aborted) return toCompletion(await stopRecord(runtime, current.number, inner), text || "Synchronous agent was stopped.", childKind);
      throw toError(failure);
    }
  }
  return toCompletion(current, text, childKind);
}

/**
 * Tworzy launcher agentów związany z kontekstem jednego wywołania narzędzia. Udostępnia tryb
 * uruchomienia w tle oraz tryb synchroniczny śledzący agenta do stanu końcowego.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Launcher agentów z trybem w tle i trybem synchronicznym.
 */
function createAgentLauncher(context: ToolContext): AgentLauncher {
  const childKindOf = (spec: AgentSpec): AgentChildKind => (spec.launchMode === "fork" ? "fork" : "agent");
  return {
    async launchBackground(spec, input) {
      const runtime = runtimeOf(context);
      const record = launch(runtime, toStartParameters(spec, input, runtime, context.cwd), context.clock.now());
      return { agentId: record.id, number: record.number };
    },
    async runSynchronous(spec, input, signal) {
      const runtime = runtimeOf(context);
      const record = launch(runtime, toStartParameters(spec, input, runtime, context.cwd), context.clock.now());
      return followToEnd(runtime, record, childKindOf(spec), { ...context, signal }, signal);
    },
  };
}

export { createAgentLauncher, finalStatus, followToEnd, recordAccounting, resolveRole, resolveType, toCompletion, toStartParameters };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
