// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/progress.ts
// Responsibility:   moduł gromadzi podsumowania postępu agenta i historię tur: zapisuje krótkie podsumowania po turach, przycina historię do limitu oraz udostępnia migawkę dla warstwy widoku i wyniku odczytu postępu agenta.
// Dependencies:     odczyt konfiguracji definicji agentów z modułu agents/definitions; typ EnvSource z modułu config; typ podsumowania postępu z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readAgentDefinitionsConfig } from "./definitions.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { AgentProgress } from "./shared-types.ts";

/** Domyślny limit długości podsumowania wyrażony w liczbie znaków. */
const DEFAULT_SUMMARY_LIMIT = 200;

/** Konfiguracja gromadzenia postępu: flaga włączenia oraz maksymalna długość historii. */
interface ProgressConfig {
  enabled: boolean;
  historyMax: number;
}

/**
 * Odczytuje konfigurację gromadzenia postępu z konfiguracji definicji agentów.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych.
 * @returns Konfiguracja gromadzenia postępu.
 */
function readProgressConfig(env?: EnvSource): ProgressConfig {
  return readAgentDefinitionsConfig(env).progress;
}

/**
 * Skraca tekst do podsumowania, zwijając białe znaki i przycinając nadmiarową długość.
 *
 * @param text Tekst wejściowy do skrócenia.
 * @param limit Maksymalna długość podsumowania; wartość mniejsza niż jeden daje łańcuch pusty.
 * @returns Skrócone podsumowanie o długości nieprzekraczającej limitu.
 */
function summarize(text: string, limit: number = DEFAULT_SUMMARY_LIMIT): string {
  if (limit < 1) return "";
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length <= limit ? collapsed : collapsed.slice(0, limit - 1) + "…";
}

/**
 * Rejestrator postępu agentów utrzymujący historię podsumowań w pamięci, przycinający ją do limitu
 * oraz udostępniający najnowszy wpis, pełną historię i migawkę wszystkich agentów.
 */
class ProgressTracker {
  private readonly byAgent = new Map<number, AgentProgress[]>();
  private readonly config: ProgressConfig;
  private readonly now: () => number;
  constructor(config: ProgressConfig, now: () => number = Date.now) {
    this.config = config;
    this.now = now;
  }

  /**
   * Zapisuje podsumowanie postępu agenta, o ile gromadzenie postępu jest włączone, i przycina
   * historię do skonfigurowanego limitu.
   *
   * @param agentNumber Numer agenta, którego dotyczy wpis.
   * @param summaryText Tekst podsumowania przed skróceniem.
   * @returns Zapisany wpis postępu albo wartość undefined, gdy gromadzenie jest wyłączone.
   * @remarks Metoda modyfikuje wewnętrzną historię postępu.
   */
  record(agentNumber: number, summaryText: string): AgentProgress | undefined {
    if (!this.config.enabled) return undefined;
    const entry: AgentProgress = { number: agentNumber, summary: summarize(summaryText), updatedAt: this.now() };
    const list = this.byAgent.get(agentNumber) ?? [];
    list.push(entry);
    while (this.config.historyMax > 0 && list.length > this.config.historyMax) list.shift();
    this.byAgent.set(agentNumber, list);
    return entry;
  }

  /**
   * Zwraca najnowszy wpis postępu wskazanego agenta.
   *
   * @param agentNumber Numer agenta.
   * @returns Najnowszy wpis postępu albo wartość undefined, gdy brak wpisów.
   */
  latest(agentNumber: number): AgentProgress | undefined {
    const list = this.byAgent.get(agentNumber);
    return list !== undefined && list.length > 0 ? list[list.length - 1] : undefined;
  }

  /**
   * Zwraca pełną historię postępu wskazanego agenta.
   *
   * @param agentNumber Numer agenta.
   * @returns Nowa tablica wpisów postępu agenta; pusta, gdy brak wpisów.
   */
  history(agentNumber: number): AgentProgress[] {
    return [...(this.byAgent.get(agentNumber) ?? [])];
  }

  /**
   * Zwraca migawkę najnowszych wpisów postępu wszystkich agentów, uporządkowaną według numeru agenta.
   *
   * @returns Nowa tablica najnowszych wpisów postępu, po jednym na agenta, posortowana rosnąco.
   */
  snapshot(): AgentProgress[] {
    const rows: AgentProgress[] = [];
    for (const list of this.byAgent.values()) {
      const last = list[list.length - 1];
      if (last !== undefined) rows.push(last);
    }
    return rows.sort((a, b) => a.number - b.number);
  }
}

export { DEFAULT_SUMMARY_LIMIT, readProgressConfig, summarize, ProgressTracker };
export type { ProgressConfig };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
