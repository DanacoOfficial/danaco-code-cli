// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/types.
//
// Odpowiedzialność: moduł definiuje wspólne typy danych sektora agentów, w tym
// identyfikatory, tryby uruchomienia i izolacji, stany cyklu życia, budżet, rejestr
// zużycia oraz specyfikację i status agenta.
//
// Zależności: brak zależności zewnętrznych; moduł udostępnia wyłącznie deklaracje typów.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

/** Unikatowy identyfikator agenta reprezentowany jako łańcuch znaków. */
type AgentId = string;

/** Źródło pochodzenia definicji agenta: wbudowane, użytkownika, z pluginu lub projektu. */
type AgentSource = "built-in" | "user" | "plugin" | "project";

/** Tryb uruchomienia agenta: osobna sesja, sesja zagnieżdżona, kopia sesji lub sesja sąsiednia. */
type LaunchMode = "session" | "nested" | "fork" | "neighbor";

/** Tryb izolacji wykonania agenta: osobny proces, wątek lub dziedziczenie środowiska rodzica. */
type IsolationMode = "process" | "thread" | "inherit";

/** Poziom wysiłku obliczeniowego przydzielonego agentowi, od najniższego do maksymalnego. */
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Czas życia wpisu w pamięci podręcznej agenta, wyrażony jako pięć minut lub jedna godzina. */
type AgentCacheTtl = "5m" | "1h";

/** Stan cyklu życia agenta w maszynie stanów sektora agentów. */
type AgentState =
  | "created"
  | "queued"
  | "running"
  | "paused"
  | "stopping"
  | "stopped"
  | "failed"
  | "done";

/** Opcjonalne limity budżetu agenta; pominięte miary oznaczają brak limitu danej miary. */
interface Budget {
  tokens?: number;
  costUsd?: number;
  toolCalls?: number;
  wallclockSeconds?: number;
}

/** Rejestr faktycznego zużycia zasobów przez agenta we wszystkich mierzonych miarach. */
interface Spent {
  tokens: number;
  costUsd: number;
  toolCalls: number;
  wallclockSeconds: number;
}

/**
 * Specyfikacja agenta opisująca jego rolę, model, tryb uruchomienia i izolacji, dostępne
 * narzędzia oraz budżet. Pole modelCode zawiera skrót modelu w bramie gateway albo wartość
 * "inherit" oznaczającą model rodzica.
 */
interface AgentSpec {
  role: string;
  modelCode: string;
  modelInheritCap?: string;
  effort?: Effort;
  cacheTtl?: AgentCacheTtl;
  thinking?: number;
  launchMode: LaunchMode;
  isolation: IsolationMode;
  source?: AgentSource;
  tools?: string[];
  disallowedTools?: string[];
  omitDanacoMd?: boolean;
  whenToUse?: string;
  prompt: string;
  parentId?: AgentId;
  budget?: Budget;
}

/** Bieżący status agenta obejmujący jego stan, specyfikację, zużycie oraz znaczniki czasu. */
interface AgentStatus {
  id: AgentId;
  state: AgentState;
  spec: AgentSpec;
  spent: Spent;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  lastHeartbeat?: number;
  error?: string;
}

export type {
  AgentId,
  AgentSource,
  LaunchMode,
  IsolationMode,
  Effort,
  AgentCacheTtl,
  AgentState,
  Budget,
  Spent,
  AgentSpec,
  AgentStatus,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
