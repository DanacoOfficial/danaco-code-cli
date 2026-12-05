// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/review/report-findings.ts
// Responsibility:   Moduł report-findings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/review/report-findings — narzędzie ReportFindings.
 *
 * Odpowiedzialność: moduł definiuje narzędzie ReportFindings, czyli werdykt przeglądu kodu. Model
 * zgłasza listę ustaleń (plik, wiersz, kategoria, scenariusz awarii, werdykt), a narzędzie waliduje
 * je wobec schematu referencji, buduje widok tabeli dla Operatora i przekazuje raport do portu
 * hosta.
 *
 * Zależności: moduł korzysta z typów narzędzi i widoków Code CLI.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { panel, table, viewModel } from "../../view/index.ts";
import type { TableCell, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";

/** To nazwa narzędzia (PascalCase, parytet z referencją). */
const REPORT_FINDINGS = "ReportFindings";

/** Poziom wysiłku, na którym przebiegł przegląd. */
type ReviewLevel = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * To dopuszczalne poziomy przeglądu w kolejności rosnącej.
 */
const REVIEW_LEVELS: readonly ReviewLevel[] = ["low", "medium", "high", "xhigh", "max"];

/** To werdykt pojedynczego ustalenia po weryfikacji. */
type Verdict = "CONFIRMED" | "PLAUSIBLE";

/**
 * To dopuszczalne werdykty ustalenia.
 */
const VERDICTS: readonly Verdict[] = ["CONFIRMED", "PLAUSIBLE"];

/** To skutek po zastosowaniu poprawki (tylko przy ponownym zgłoszeniu). */
type Outcome = "fixed" | "skipped" | "no_change_needed";

/**
 * To dopuszczalne skutki zastosowania poprawki.
 */
const OUTCOMES: readonly Outcome[] = ["fixed", "skipped", "no_change_needed"];

/** Pojedyncze ustalenie przeglądu; `file`, `summary` i `failure_scenario` są obowiązkowe. */
interface Finding {
  readonly file: string;
  readonly line?: number;
  readonly summary: string;
  readonly short_summary?: string;
  readonly failure_scenario: string;
  readonly category?: string;
  readonly verdict?: Verdict;
  readonly outcome?: Outcome;
}

/** To raport przeglądu przekazywany hostowi: poziom wysiłku i ustalenia uszeregowane przez model. */
interface ReviewReport {
  readonly level?: ReviewLevel;
  readonly findings: readonly Finding[];
}

/** Port hosta: odbiera werdykt przeglądu do renderu w interfejsie. Domyślnie port nie wykonuje żadnej czynności. */
type FindingsSink = (report: ReviewReport) => void;

/** Zależności narzędzia; `sink` wstrzykuje integrator, aby zasilić interfejs hosta. */
interface ReportFindingsDeps {
  sink?: FindingsSink;
}

/** To ograniczenia liczby ustaleń i długości etykiet zgodne z referencją. */
const MAX_FINDINGS = 32;
const SHORT_SUMMARY_MAX = 60;
const CATEGORY_MAX = 40;

/** To opis narzędzia dla modelu w układzie przyjętym dla narzędzi (instrukcje, zakaz, przykład). */
const REPORT_FINDINGS_DESCRIPTION = `Zgłasza wynik przeglądu kodu jako listę ustaleń do renderu w interfejsie hosta.

# Instrukcje
- findings to ustalenia po weryfikacji, uszeregowane od najpoważniejszego; pusta lista oznacza brak ustaleń.
- Każde ustalenie wymaga pól file (ścieżka względem repozytorium), summary (jedno zdanie o defekcie) i failure_scenario (wejście lub stan prowadzący do złego wyniku albo awarii).
- line kotwiczy ustalenie w wierszu (liczony od 1); short_summary to zwięzła etykieta do ${SHORT_SUMMARY_MAX} znaków, category to slug typu ustalenia do ${CATEGORY_MAX} znaków.
- verdict (CONFIRMED albo PLAUSIBLE) ustawia się po przebiegu weryfikacji; outcome (fixed, skipped, no_change_needed) tylko przy ponownym zgłoszeniu po zastosowaniu poprawek.
- level opisuje poziom wysiłku przeglądu (low, medium, high, xhigh, max).

NIE należy zgłaszać ustaleń niezweryfikowanych ani jednocześnie wypisywać ich w treści odpowiedzi; werdykt niesie wyłącznie to narzędzie.

Przykład: findings [{ file „src/a.ts”, line 42, summary „Brak sprawdzenia null przed użyciem”, failure_scenario „wejście {x:null} → wyjątek” }].`;

/** To schemat pojedynczego ustalenia zgodny z referencją. */
const FINDING_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    file: { type: "string", description: "Ścieżka pliku względem repozytorium, w którym leży ustalenie." },
    line: { type: "integer", description: "Wiersz (liczony od 1), w którym ustalenie jest zakotwiczone. Domyślnie brak." },
    summary: { type: "string", description: "Jedno zdanie opisujące defekt." },
    short_summary: { type: "string", maxLength: SHORT_SUMMARY_MAX, description: "Zwięzła etykieta do interfejsu (do " + SHORT_SUMMARY_MAX + " znaków). Domyślnie brak." },
    failure_scenario: { type: "string", description: "Konkretne wejście lub stan prowadzące do złego wyniku albo awarii." },
    category: { type: "string", maxLength: CATEGORY_MAX, description: "Slug typu ustalenia (np. correctness, efficiency). Domyślnie brak." },
    verdict: { type: "string", enum: [...VERDICTS], description: "Werdykt weryfikacji: CONFIRMED albo PLAUSIBLE. Domyślnie brak." },
    outcome: { type: "string", enum: [...OUTCOMES], description: "Skutek po zastosowaniu poprawki: fixed, skipped albo no_change_needed. Domyślnie brak." },
  },
  required: ["file", "summary", "failure_scenario"],
  additionalProperties: false,
};

/** To schemat wejścia narzędzia. */
const REPORT_FINDINGS_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    level: { type: "string", enum: [...REVIEW_LEVELS], description: "Poziom wysiłku przeglądu: low, medium, high, xhigh albo max. Domyślnie brak." },
    findings: { type: "array", items: FINDING_SCHEMA, description: "Zweryfikowane ustalenia od najpoważniejszego; pusta lista, gdy nic nie zostało potwierdzone." },
  },
  required: ["findings"],
  additionalProperties: false,
};

/** To przycięty napis z pola albo pusty napis dla braku wartości. */
function textOf(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Przepisuje jedno ustalenie z wejścia; pola opcjonalne są dołączane tylko, gdy obecne. */
function parseFinding(raw: unknown, index: number): Finding {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new ToolError("invalid_argument", "findings[" + index + "] must be an object.");
  const value = raw as Record<string, unknown>;
  const file = textOf(value["file"]);
  const summary = textOf(value["summary"]);
  const failureScenario = textOf(value["failure_scenario"]);
  if (file === "") throw new ToolError("invalid_argument", "findings[" + index + "].file is required.");
  if (summary === "") throw new ToolError("invalid_argument", "findings[" + index + "].summary is required.");
  if (failureScenario === "") throw new ToolError("invalid_argument", "findings[" + index + "].failure_scenario is required.");
  const finding: Finding = { file, summary, failure_scenario: failureScenario };
  const line = value["line"];
  const shortSummary = textOf(value["short_summary"]);
  const category = textOf(value["category"]);
  const verdict = value["verdict"];
  const outcome = value["outcome"];
  return {
    ...finding,
    ...(typeof line === "number" && Number.isInteger(line) ? { line } : {}),
    ...(shortSummary !== "" ? { short_summary: shortSummary } : {}),
    ...(category !== "" ? { category } : {}),
    ...(verdict !== undefined ? { verdict: verdict as Verdict } : {}),
    ...(outcome !== undefined ? { outcome: outcome as Outcome } : {}),
  };
}

/** Składa raport z wejścia: poziom i ustalenia, z kontrolą liczby ustaleń. */
function parseReport(input: Record<string, unknown>): ReviewReport {
  const rawFindings = input["findings"];
  if (!Array.isArray(rawFindings)) throw new ToolError("invalid_argument", "findings must be an array.");
  if (rawFindings.length > MAX_FINDINGS) throw new ToolError("invalid_argument", "findings must have at most " + MAX_FINDINGS + " items.");
  const findings = rawFindings.map((raw, index) => parseFinding(raw, index));
  const level = input["level"];
  return typeof level === "string" ? { level: level as ReviewLevel, findings } : { findings };
}

/** To lokalizacja ustalenia: ścieżka pliku i wiersz, gdy podany. */
function locationOf(finding: Finding): string {
  return finding.line !== undefined ? finding.file + ":" + finding.line : finding.file;
}

/** Buduje widok tabeli ustaleń; pusta lista daje panel z komunikatem o braku ustaleń. */
function findingsView(report: ReviewReport): ViewNode {
  const title = REPORT_FINDINGS + (report.level !== undefined ? " (" + report.level + ")" : "");
  if (report.findings.length === 0) return panel(title, "Brak ustaleń.");
  const columns = [
    { key: "rank", label: "#" },
    { key: "location", label: "plik:wiersz" },
    { key: "category", label: "kategoria" },
    { key: "verdict", label: "werdykt" },
    { key: "summary", label: "opis" },
  ];
  const rows: TableCell[][] = report.findings.map((finding, index) => [
    String(index + 1),
    locationOf(finding),
    finding.category ?? "",
    finding.verdict ?? "",
    finding.short_summary ?? finding.summary,
  ]);
  return { ...panel(title), children: [table(columns, rows)] };
}

/** To tekst zapasowy dla modelu: liczba ustaleń i ich lokalizacje. */
function findingsText(report: ReviewReport): string {
  if (report.findings.length === 0) return "ReportFindings: 0 findings.";
  const head = "ReportFindings: " + report.findings.length + " finding(s)" + (report.level !== undefined ? " at level " + report.level : "") + ".";
  const lines = report.findings.map((finding, index) => index + 1 + ". " + locationOf(finding) + " — " + (finding.short_summary ?? finding.summary));
  return [head, ...lines].join("\n");
}

/**
 * Tworzy definicję narzędzia ReportFindings. Narzędzie jest odczytowe (nie zmienia plików), więc
 * kontrola uprawnień rozstrzyga je przed wywołaniem; zweryfikowany raport trafia do portu hosta.
 */
function createReportFindingsTool(deps: ReportFindingsDeps = {}): ToolDefinition {
  return {
    name: REPORT_FINDINGS,
    title: "Werdykt przeglądu kodu",
    description: REPORT_FINDINGS_DESCRIPTION,
    inputSchema: REPORT_FINDINGS_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(input, _context: ToolContext): Promise<ToolResult> {
      const report = parseReport(input);
      deps.sink?.(report);
      const data = { level: report.level ?? null, count: report.findings.length, findings: report.findings };
      return { view: viewModel(findingsView(report)), data, text: findingsText(report) };
    },
  };
}

/** To narzędzia podsystemu przeglądu w kolejności rejestracji. */
const REVIEW_TOOLS: readonly ToolDefinition[] = [createReportFindingsTool()];

export { REPORT_FINDINGS, REPORT_FINDINGS_DESCRIPTION, REPORT_FINDINGS_SCHEMA, REVIEW_LEVELS, VERDICTS, OUTCOMES, createReportFindingsTool, REVIEW_TOOLS, parseReport };
export type { Finding, ReviewReport, ReviewLevel, Verdict, Outcome, FindingsSink, ReportFindingsDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
