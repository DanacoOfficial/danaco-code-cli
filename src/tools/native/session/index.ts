// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: indeks programu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł pełni rolę publicznego punktu zbiorczego programu sesji;
//   udostępnia definicje narzędzi Report oraz Status jako jednolitą, niezmienną listę
//   gotową do rejestracji przez gospodarza narzędzi oraz reeksportuje typy opisujące
//   wymianę danych z innymi programami. Moduł nie realizuje logiki dziedzinowej ani nie
//   wywołuje efektów ubocznych.
// Zależności: definicje narzędzi z modułów report oraz status, a także kontrakt
//   ToolDefinition udostępniany przez rdzeń sektora narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../core/index.ts";
import { report } from "./report.ts";
import { status } from "./status.ts";

/**
 * Niezmienna lista definicji narzędzi udostępnianych przez program sesji. Lista obejmuje
 * narzędzie Report, składające raport sesji, oraz narzędzie Status, prezentujące pulpit
 * sesji, i jest przeznaczona do rejestracji w gospodarzu narzędzi natywnych.
 */
const tools: readonly ToolDefinition[] = [report, status];

export { tools, report, status };
export type { TaskEntry, TasksReader, AgentEntry, AgentsReader, EvidenceEntry, VerifyReader, RevisionEntry, GitReader, BudgetEntry, CostReader } from "./services.ts";
export type { StatusSnapshot, Section } from "./status-build.ts";
export type { Report } from "./report-build.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
