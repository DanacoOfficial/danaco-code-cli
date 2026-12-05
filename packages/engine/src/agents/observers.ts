// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/observers.ts
// Responsibility:   moduł obsługuje agentów obserwatorów, to jest opcjonalny mechanizm, który co określoną liczbę tur uruchamia agenta tylko do odczytu oceniającego pracę rodzica. Mechanizm jest domyślnie wyłączony, a obserwator nie zmienia stanu.
// Dependencies:     lista narzędzi zakazanych tylko do odczytu z modułu agents/builtins; odczyt konfiguracji definicji agentów z modułu agents/definitions; typ EnvSource z modułu config; typy agentów oraz typ konfiguracji obserwatora.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { READ_ONLY_DISALLOWED } from "./builtins.ts";
import { readAgentDefinitionsConfig } from "./definitions.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { AgentSpec, IsolationMode, LaunchMode } from "./types.ts";
import type { ObserverConfig } from "./shared-types.ts";

/** Domyślny typ agenta obserwatora stosowany, gdy konfiguracja nie wskazuje typu. */
const DEFAULT_OBSERVER_TYPE = "Explore";

/**
 * Odczytuje konfigurację obserwatora z konfiguracji definicji agentów.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych.
 * @returns Konfiguracja obserwatora.
 */
function readObserverConfig(env?: EnvSource): ObserverConfig {
  return readAgentDefinitionsConfig(env).observers;
}

/**
 * Ustala typ agenta obserwatora na podstawie konfiguracji.
 *
 * @param config Konfiguracja obserwatora.
 * @returns Typ agenta obserwatora; typ domyślny, gdy konfiguracja nie wskazuje typu.
 */
function observerAgentType(config: ObserverConfig): string {
  return config.agentType !== "" ? config.agentType : DEFAULT_OBSERVER_TYPE;
}

/**
 * Ustala, czy w danej turze wypada uruchomić obserwatora.
 *
 * @param config Konfiguracja obserwatora.
 * @param turn Numer bieżącej tury rodzica.
 * @returns Wartość prawdziwa, gdy obserwacja wypada w tej turze; w przeciwnym razie fałszywa.
 */
function shouldObserve(config: ObserverConfig, turn: number): boolean {
  if (!config.enabled || config.everyNTurns <= 0 || turn <= 0) return false;
  return turn % config.everyNTurns === 0;
}

/** Opcje budowy specyfikacji obserwatora: tryb uruchomienia, tryb izolacji oraz identyfikator rodzica. */
interface ObserverSpecOptions {
  launchMode: LaunchMode;
  isolation: IsolationMode;
  parentId?: string;
}

/**
 * Buduje specyfikację agenta obserwatora, o ile obserwacja jest włączona.
 *
 * @param config Konfiguracja obserwatora.
 * @param parentModelCode Model rodzica przypisywany obserwatorowi.
 * @param prompt Treść przekazywana obserwatorowi.
 * @param options Opcje budowy specyfikacji obserwatora.
 * @returns Specyfikacja obserwatora albo wartość undefined, gdy obserwacja jest wyłączona.
 */
function buildObserverSpec(config: ObserverConfig, parentModelCode: string, prompt: string, options: ObserverSpecOptions): AgentSpec | undefined {
  if (!config.enabled) return undefined;
  return {
    role: observerAgentType(config),
    modelCode: parentModelCode,
    launchMode: options.launchMode,
    isolation: options.isolation,
    disallowedTools: READ_ONLY_DISALLOWED,
    omitDanacoMd: true,
    whenToUse: "Observes the parent agent and reports risks without changing state.",
    prompt,
    ...(options.parentId !== undefined ? { parentId: options.parentId } : {}),
  };
}

/**
 * Harmonogram obserwatora zliczający tury rodzica i sygnalizujący, kiedy wypada obserwacja.
 * Operacja resetu zeruje licznik przy rozpoczęciu pracy nowego agenta.
 */
class ObserverScheduler {
  private turn = 0;
  private readonly config: ObserverConfig;
  constructor(config: ObserverConfig) {
    this.config = config;
  }
  /**
   * Zwiększa licznik tur o jeden i ustala, czy po tym zwiększeniu wypada obserwacja.
   *
   * @returns Wartość prawdziwa, gdy w bieżącej turze wypada obserwacja; w przeciwnym razie fałszywa.
   * @remarks Metoda modyfikuje wewnętrzny licznik tur.
   */
  tick(): boolean {
    this.turn += 1;
    return shouldObserve(this.config, this.turn);
  }
  /**
   * Zeruje licznik tur harmonogramu.
   *
   * @remarks Metoda modyfikuje wewnętrzny licznik tur.
   */
  reset(): void {
    this.turn = 0;
  }
  /**
   * Zwraca bieżącą wartość licznika tur.
   *
   * @returns Aktualna liczba zliczonych tur.
   */
  currentTurn(): number {
    return this.turn;
  }
}

export { DEFAULT_OBSERVER_TYPE, readObserverConfig, observerAgentType, shouldObserve, buildObserverSpec, ObserverScheduler };
export type { ObserverSpecOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
