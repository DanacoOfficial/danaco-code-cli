// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera definicje narzędzi przeglądu zmian w jedną kolekcję
//   rejestrowalną oraz reeksportuje funkcje i typy składowej przeglądu używane przez pozostałe
//   moduły programu agents, stanowiąc jedyny publiczny punkt wejścia składowej przeglądu.
// Zależności: typ `ToolDefinition` rdzenia narzędzi natywnych oraz definicje narzędzi, funkcje
//   i typy modułów `handback`, `merge`, `review`, `services`, `checklist` i `verdict`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../../core/index.ts";
import { agentHandback } from "./handback.ts";
import { agentMerge } from "./merge.ts";
import { agentReview } from "./review.ts";

/** Kolekcja definicji narzędzi składowej przeglądu udostępniana warstwie rejestrującej narzędzia natywne. */
const tools: readonly ToolDefinition[] = [agentHandback, agentReview, agentMerge];

export { tools, agentHandback, agentReview, agentMerge };
export { expectHandback, readHandback, NUMBER_VARIABLE } from "./handback.ts";
export type { HandbackRecord, AcceptedResult, HandbackStatus } from "./handback.ts";
export { AGENTS_SERVICE } from "./services.ts";
export type { AgentsService, AgentRecord, PanelRequest, PanelOutcome } from "./services.ts";
export { FINDINGS_SCHEMA, ITEMS } from "./checklist.ts";
export { buildVerdict, parseReport, verdictText } from "./verdict.ts";
export type { Verdict, ReviewerReport, MergedFinding, Finding } from "./verdict.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
