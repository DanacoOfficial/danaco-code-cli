// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/agents-view (sektor view Danaco Code).
// Odpowiedzialność: moduł buduje model widoku agentów pracujących w tle, prezentujący
//   stan, koszt oraz możliwość ponowienia poszczególnych agentów. Udostępnia karty z
//   akcją ponowienia dla agentów w stanie końcowym, przekształcenie opisu agenta na
//   wiersz widoku oraz odczyt znacznika ponowienia z konfiguracji zmiennych środowiska.
//   Tryb zwięzły ogranicza zestaw prezentowanych pól.
// Zależności: konstruktory węzłów z modułu `builders`, typy modelu widoku z modułu
//   `view-model` oraz typ wiersza widoku agentów z sektora narzędzi agentowych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { cards, viewModel, withId } from "./builders.ts";
import type { Card, KeyValueEntry, Severity, ViewAction, ViewModel } from "./view-model.ts";
import type { AgentsViewRow } from "../agents/shared-types.ts";

/** Nazwa zmiennej środowiska niosącej numer agenta wskazanego do ponowienia. */
const AGENT_VIEW_RELAUNCH_ENV_KEY = "DANACO_AGENT_VIEW_RELAUNCH";

/** Domyślna nazwa narzędzia obsługującego akcję ponowienia agenta. */
const DEFAULT_RELAUNCH_TOOL = "AgentControl";

/** Opis agenta w tle będący źródłem danych dla karty widoku. */
interface AgentViewSource {
  number: number;
  name: string;
  state: string;
  costUsd: number;
  running: boolean;
  final: boolean;
}

/** Opcje budowy modelu widoku agentów: tryb zwięzły i nazwa narzędzia ponowienia. */
interface AgentsViewOptions {
  simple?: boolean;
  relaunchTool?: string;
}

/**
 * Wyznacza wagę komunikatu odpowiadającą stanowi agenta.
 *
 * @param state Nazwa stanu agenta.
 * @param running Znacznik informujący, czy proces agenta nadal pracuje.
 * @returns Waga komunikatu: błąd dla stanów błędnych, ostrzeżenie dla zatrzymania,
 *   informacja dla pracy w toku oraz powodzenie dla stanów pozostałych.
 */
function severityOfState(state: string, running: boolean): Severity {
  if (state === "error" || state === "failed") return "error";
  if (state === "stopped") return "warning";
  if (running) return "info";
  return "success";
}

/**
 * Przekształca opisy agentów na wiersze widoku agentów. Agent w stanie końcowym i bez
 * żywego procesu zostaje oznaczony jako nadający się do ponowienia; agent pracujący nie.
 *
 * @param sources Opisy agentów źródłowych.
 * @returns Lista wierszy widoku agentów z wyznaczonym znacznikiem możliwości ponowienia.
 */
function toAgentsViewRows(sources: AgentViewSource[]): AgentsViewRow[] {
  return sources.map((source) => ({
    number: source.number,
    name: source.name,
    state: source.state,
    costUsd: source.costUsd,
    relaunchable: source.final && !source.running,
  }));
}

/**
 * Odczytuje znacznik ponowienia z konfiguracji zmiennych środowiska i zwraca numer
 * wskazanego agenta. Wartość nieustawiona, niebędąca liczbą całkowitą albo niedodatnia
 * jest traktowana jako brak znacznika.
 *
 * @param env Mapa zmiennych środowiska, z której odczytywany jest znacznik.
 * @returns Numer agenta wskazanego do ponowienia albo wartość `undefined` przy braku
 *   poprawnego znacznika.
 */
function consumeRelaunchMarker(env: Record<string, string | undefined>): number | undefined {
  const raw = env[AGENT_VIEW_RELAUNCH_ENV_KEY];
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Buduje akcję ponowienia agenta o podanym numerze.
 *
 * @param number Numer agenta, którego dotyczy akcja.
 * @param tool Nazwa narzędzia obsługującego ponowienie.
 * @returns Akcja operatora wywołująca ponowienie wskazanego agenta.
 */
function relaunchAction(number: number, tool: string): ViewAction {
  return { id: "relaunch-" + String(number), label: "relaunch", intent: "primary", tool, args: { verb: "respawn", targets: [number] } };
}

/**
 * Buduje kartę widoku dla pojedynczego agenta. W trybie pełnym karta zawiera koszt
 * działania, a dla agenta w stanie końcowym bez żywego procesu akcję ponowienia.
 *
 * @param source Opis agenta źródłowego.
 * @param options Opcje budowy modelu widoku agentów.
 * @returns Karta widoku reprezentująca agenta.
 */
function agentCard(source: AgentViewSource, options: AgentsViewOptions): Card {
  const severity = severityOfState(source.state, source.running);
  const fields: KeyValueEntry[] = [{ key: "state", value: source.state, severity }];
  if (options.simple !== true) fields.push({ key: "cost", value: source.costUsd.toFixed(2) + " USD" });
  const card: Card = { title: "agent #" + String(source.number) + ": " + (source.name || "-"), id: "agent-" + String(source.number), severity, fields };
  if (source.final && !source.running) card.actions = [relaunchAction(source.number, options.relaunchTool ?? DEFAULT_RELAUNCH_TOOL)];
  return card;
}

/**
 * Składa model widoku agentów w tle z kart reprezentujących poszczególnych agentów.
 *
 * @param sources Opisy agentów źródłowych.
 * @param options Opcje budowy modelu widoku; domyślnie zestaw pusty.
 * @returns Model widoku agentów w tle zawierający karty ze stanem, kosztem i akcją
 *   ponowienia.
 */
function agentsViewModel(sources: AgentViewSource[], options: AgentsViewOptions = {}): ViewModel {
  return viewModel(withId(cards(sources.map((source) => agentCard(source, options))), "agents-view"));
}

export {
  AGENT_VIEW_RELAUNCH_ENV_KEY,
  DEFAULT_RELAUNCH_TOOL,
  agentsViewModel,
  consumeRelaunchMarker,
  toAgentsViewRows,
};
export type { AgentViewSource, AgentsViewOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
