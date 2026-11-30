// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: services (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje wąski interfejs usługi programu agents używany przez panel
//   przeglądu, udostępnia dostęp do tej usługi w wariancie wymaganym i opcjonalnym oraz odczytuje
//   ustawienia Operatora programu agents.
// Zależności: typy schematu i kontekstu rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { JsonSchemaObject, ToolContext } from "../../core/index.ts";

/** Nazwa interfejsu programu `agents` w `context.service`; podłącza go integrator. */
const AGENTS_SERVICE = "agents";

/** Wpis agenta w zakresie potrzebnym panelowi przeglądu: numer, aktywność, katalog, worktree, gałąź i zakres zapisu. */
interface AgentRecord {
  number: number;
  active: boolean;
  directory: string;
  worktree: string | null;
  branch: string | null;
  writeScope: readonly string[];
}

/** Żądanie uruchomienia recenzenta panelu: zadanie, przedmiot, katalog, wymagany schemat wyniku i parametry wykonania. */
interface PanelRequest {
  task: string;
  description: string;
  type: "weryfikator";
  directory: string;
  resultSchema: JsonSchemaObject;
  model?: string;
  effort?: string;
  maxTurns?: number;
  budgetUsd?: number;
  signal: AbortSignal;
  onProgress?: (note: string) => void;
}

/** Wynik pracy recenzenta panelu: numer agenta, stan końcowy, tekst wyniku, wartość strukturalna i koszt. */
interface PanelOutcome {
  number: number;
  state: "done" | "error" | "stopped";
  text: string;
  result: unknown;
  costUsd: number;
}

/** Wąski interfejs programu `agents`: stan agenta oraz przebieg agenta tylko do odczytu do końca tury. */
interface AgentsService {
  describe(number: number): AgentRecord | undefined;
  run(request: PanelRequest): Promise<PanelOutcome>;
  handback?(number: number, path: string): void;
}

/**
 * Pobiera usługę programu agents z kontekstu wywołania.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Usługa programu agents.
 * @throws Błąd kontekstu, gdy usługa nie została podłączona.
 */
function agentsService(context: ToolContext): AgentsService {
  return context.service<AgentsService>(AGENTS_SERVICE);
}

/**
 * Pobiera usługę programu agents, jeśli została podłączona.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Usługa programu agents albo wartość `null`, gdy nie jest dostępna.
 */
function optionalAgents(context: ToolContext): AgentsService | null {
  try {
    return agentsService(context);
  } catch {
    return null;
  }
}

/** Liczba z ustawienia Operatora `DANACO_TOOLS_AGENTS_<NAZWA>`; wartość błędna daje wartość domyślną. */
function agentsSetting(context: ToolContext, name: string, fallback: number): number {
  const raw = context.env["DANACO_TOOLS_AGENTS_" + name];
  const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Odczytuje logiczne ustawienie Operatora programu agents o podanej nazwie.
 *
 * @param context Kontekst wywołania narzędzia zawierający zmienne środowiskowe.
 * @param name Nazwa ustawienia bez przedrostka programu.
 * @param fallback Wartość domyślna stosowana przy braku wartości.
 * @returns Wartość logiczna ustawienia albo wartość domyślna.
 */
function agentsFlag(context: ToolContext, name: string, fallback: boolean): boolean {
  const raw = context.env["DANACO_TOOLS_AGENTS_" + name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  return raw === "1" || raw === "true" || raw === "yes";
}

export { AGENTS_SERVICE, agentsService, optionalAgents, agentsSetting, agentsFlag };
export type { AgentRecord, PanelRequest, PanelOutcome, AgentsService };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
