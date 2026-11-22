// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: api (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia usługę programową `agents`, przez którą inne programy
//   odczytują wykaz agentów sesji, pojedyncze wpisy oraz koszt, a także uruchamiają, zatrzymują,
//   odczytują wynik i obserwują agentów w zadaniu wywołującego narzędzia.
// Zależności: typ `ToolContext` rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `common`, `start` i `turn`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolContext } from "../core/index.ts";
import { agentView, runtimeOf } from "./common.ts";
import type { AgentView } from "./common.ts";
import { launchAgent } from "./start.ts";
import type { StartInput } from "./start.ts";
import { stopCurrentTurn } from "./turn.ts";

/** Zestawienie kosztu agentów sesji: koszt poniesiony, budżet łączny i budżet pozostały. */
interface AgentsCost {
  spentUsd: number;
  budgetUsd: number;
  remainingUsd: number | null;
}

/** Wynik uruchomienia agenta: przydzielony numer, nota przygotowania i obietnica końca pierwszej tury. */
interface StartedAgent {
  number: number;
  note: string;
  finished: Promise<AgentView>;
}

/** Miejsce pracy agenta opisuje katalog roboczy, katalog wyjściowy, gałąź i zadanie; gałąź pozostaje pusta, gdy agent nie ma własnego worktree. */
interface AgentWorkspace {
  directory: string;
  baseDirectory: string;
  branch: string;
  task: string;
}

/** Usługa `agents` dla innych programów; metody działają w zadaniu wywołania, którego kontekst otrzymują. */
interface AgentsService {
  list(context: ToolContext): AgentView[];
  get(context: ToolContext, number: number): AgentView | null;
  cost(context: ToolContext): AgentsCost;
  /** Uruchamia agenta w zadaniu wywołującego narzędzia; `stop` kończy wtedy samą turę agenta, a nie całe zadanie. */
  start(context: ToolContext, input: StartInput): Promise<StartedAgent>;
  stop(context: ToolContext, number: number, reason: string): boolean;
  result(context: ToolContext, number: number): string;
  workspace(context: ToolContext, number: number): AgentWorkspace | null;
  /** Zgłasza każdą zmianę stanu agenta sesji tego kontekstu; odbiorcy innych sesji procesu jej nie widzą. */
  subscribe(context: ToolContext, listener: (view: AgentView) => void): () => void;
}

/**
 * Implementacja usługi `agents`. Każda metoda tworzy zależności wywołania na podstawie
 * przekazanego kontekstu i działa w zadaniu wywołującego, dzięki czemu operacje odczytu nie
 * wpływają na stan innych sesji procesu.
 */
const agentsService: AgentsService = {
  list: (context) => runtimeOf(context).store.all().map(agentView),
  get: (context, number) => {
    const record = runtimeOf(context).store.find(number);
    return record === null ? null : agentView(record);
  },
  cost: (context) => {
    const runtime = runtimeOf(context);
    const spentUsd = runtime.store.all().reduce((sum, record) => sum + record.costUsd, 0);
    const budgetUsd = runtime.settings.budgetTotalUsd;
    return { spentUsd, budgetUsd, remainingUsd: budgetUsd > 0 ? Math.max(budgetUsd - spentUsd, 0) : null };
  },
  start: async (context, input) => {
    const launched = await launchAgent(context, input, true);
    return { number: launched.record.number, note: launched.note, finished: launched.turn.then(agentView) };
  },
  stop: (context, number, reason) => {
    const runtime = runtimeOf(context);
    const record = runtime.store.find(number);
    return record === null ? false : stopCurrentTurn(runtime, record, reason);
  },
  result: (context, number) => {
    const runtime = runtimeOf(context);
    return runtime.store.find(number) === null ? "" : runtime.store.readResult(number);
  },
  workspace: (context, number) => {
    const record = runtimeOf(context).store.find(number);
    return record === null ? null : { directory: record.directory, baseDirectory: record.baseDirectory, branch: record.branch, task: record.task };
  },
  subscribe: (context, listener) => runtimeOf(context).store.subscribe((record) => listener(agentView(record))),
};

export { agentsService };
export type { AgentWorkspace, AgentsCost, AgentsService, StartedAgent };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
