// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/review/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/review — rejestracja narzędzi przeglądu.
 *
 * Odpowiedzialność: moduł buduje listę narzędzi przeglądu kodu i rejestruje je w rejestrze narzędzi;
 * błąd rejestracji jest zgłaszany jako wyjątek.
 *
 * Zależności: moduł korzysta z rejestru narzędzi oraz z modułu `report-findings`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { REVIEW_TOOLS, createReportFindingsTool } from "./report-findings.ts";
import type { ReportFindingsDeps } from "./report-findings.ts";

/**
 * Buduje listę narzędzi przeglądu kodu.
 *
 * @param deps Zależności narzędzia ReportFindings.
 * @returns Lista definicji narzędzi.
 */
function reviewTools(deps: ReportFindingsDeps = {}): ToolDefinition[] {
  return [createReportFindingsTool(deps)];
}

/**
 * Rejestruje narzędzia przeglądu kodu w rejestrze narzędzi.
 *
 * @param registry Rejestr narzędzi.
 * @param deps Zależności narzędzia ReportFindings.
 * @throws Error rejestracji, gdy rejestr odrzuci narzędzie.
 */
function registerReview(registry: ToolRegistry, deps: ReportFindingsDeps = {}): void {
  for (const tool of reviewTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { REVIEW_TOOLS, reviewTools, registerReview };
export { REPORT_FINDINGS, createReportFindingsTool } from "./report-findings.ts";
export type { Finding, ReviewReport, ReviewLevel, Verdict, Outcome, FindingsSink, ReportFindingsDeps } from "./report-findings.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
