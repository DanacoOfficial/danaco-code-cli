// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/contracts.
//
// Odpowiedzialność: moduł definiuje kontrakty portu wykonawczego agentów, to jest interfejsy
// zdarzeń zwrotnych wykonawcy, portu sterującego cyklem życia agenta oraz modelu widoku
// prezentowanego warstwie interfejsu.
//
// Zależności: typy AgentId, AgentSpec oraz Spent z modułu agents/types.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { AgentId, AgentSpec, Spent } from "./types.ts";

/**
 * Zbiór zdarzeń zwrotnych, które wykonawca zgłasza w trakcie pracy agenta: przyrost zużycia,
 * sygnał życia, zakończenie powodzeniem oraz zakończenie błędem.
 */
interface RunnerHooks {
  onSpent(delta: Partial<Spent>): void;
  onHeartbeat(): void;
  onDone(): void;
  onFailed(error: string): void;
}

/**
 * Port sterujący cyklem życia agenta, udostępniający operacje uruchomienia, wstrzymania,
 * wznowienia oraz zatrzymania wykonania.
 */
interface RunnerPort {
  start(id: AgentId, spec: AgentSpec, hooks: RunnerHooks): void;
  pause(id: AgentId): void;
  resume(id: AgentId): void;
  stop(id: AgentId): void;
}

/**
 * Model widoku przekazywany warstwie interfejsu, złożony z rodzaju widoku, tytułu oraz
 * nieokreślonego ładunku danych zależnego od rodzaju.
 */
interface ViewModel {
  kind: string;
  title: string;
  payload: unknown;
}

export type { RunnerPort, RunnerHooks, ViewModel };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
