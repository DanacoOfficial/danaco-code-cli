// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: verdict (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł sprawdza wyniki recenzentów względem schematu ustaleń, scala
//   powtarzające się ustalenia, waży je, wyznacza oceny punktów listy kontrolnej oraz rozstrzygnięcie
//   panelu i składa zwięzłą treść werdyktu.
// Zależności: funkcje walidacji rdzenia narzędzi natywnych oraz definicje listy kontrolnej
//   i funkcja kontroli obiektu z modułów `checklist` i `schema`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { issuesText, validateInput } from "../../core/index.ts";
import { FINDINGS_SCHEMA, ITEMS, SEVERITIES, SEVERITY_LABELS } from "./checklist.ts";
import type { ChecklistItem, Severity } from "./checklist.ts";
import { isRecord } from "./schema.ts";

/** Pojedyncze ustalenie recenzenta: waga, plik, wiersz, tytuł, dowód, propozycja naprawy i pewność. */
interface Finding {
  severity: Severity;
  file: string;
  line: number;
  title: string;
  detail: string;
  fix: string;
  confidence: number;
}

/** Wynik pracy jednego recenzenta: punkt listy kontrolnej, stan oceny, werdykt, podsumowanie, ustalenia i koszt. */
interface ReviewerReport {
  item: ChecklistItem;
  reviewer: string;
  state: "ok" | "invalid" | "failed";
  verdict: "pass" | "concerns" | "fail" | null;
  summary: string;
  findings: Finding[];
  /** Przyczyna braku oceny, gdy stan jest inny niż `ok`. */
  reason: string;
  costUsd: number;
}

/** Ustalenie scalone z kilku recenzentów: ustalenie bazowe wzbogacone o punkty listy kontrolnej, liczbę zgłaszających i wagę. */
interface MergedFinding extends Finding {
  items: ChecklistItem[];
  reporters: number;
  weight: number;
}

/** Rozstrzygnięcie panelu przeglądu: zatwierdzenie, zatwierdzenie z uwagami, żądanie zmian, odrzucenie albo niekompletna ocena. */
type Decision = "approve" | "approve_with_comments" | "request_changes" | "reject" | "incomplete";

/** Werdykt panelu przeglądu: rozstrzygnięcie, ocena łączna, oceny punktów, ustalenia scalone, liczniki wag, udział recenzentów, braki i koszt. */
interface Verdict {
  decision: Decision;
  score: number;
  itemScores: Partial<Record<ChecklistItem, number>>;
  findings: MergedFinding[];
  counts: Record<Severity, number>;
  reviewers: { total: number; ok: number };
  missing: string[];
  costUsd: number;
}

/** Opcje wyznaczania werdyktu: wagi punktów listy kontrolnej, najniższa waga blokująca oraz próg oceny. */
interface VerdictOptions {
  weights: Readonly<Record<ChecklistItem, number>>;
  blockOn: Severity;
  minScore: number;
}

const PENALTY: Readonly<Record<Severity, number>> = { critical: 40, high: 20, medium: 8, low: 3, info: 0 };
const CONFIDENCE_DEFAULT = 0.8;
const CRITICAL_CONFIDENCE_MIN = 0.5;
const CORROBORATION_BONUS = 0.25;
const LINE_DISTANCE_MAX = 3;
const TITLE_SIMILARITY_MIN = 0.5;
const DECISION_LABELS: Readonly<Record<Decision, string>> = {
  approve: "APPROVE", approve_with_comments: "APPROVE_WITH_COMMENTS", request_changes: "REQUEST_CHANGES", reject: "REJECT", incomplete: "INCOMPLETE",
};

/**
 * Zwraca pozycję wagi ustalenia w uporządkowanym wykazie wag.
 *
 * @param severity Waga ustalenia.
 * @returns Pozycja wagi w wykazie.
 */
function rank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}

/**
 * Wyszukuje obiekt JSON w tekście końcowym agenta, próbując bloku oznaczonego oraz zakresu od
 * pierwszej do ostatniej klamry.
 *
 * @param text Tekst wyniku recenzenta.
 * @returns Odczytana wartość JSON albo wartość `null`, gdy tekst nie zawiera poprawnego obiektu.
 */
function jsonFromText(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  const candidates = [fenced, text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate.trim() === "") continue;
    try {
      return JSON.parse(candidate);
    } catch {
      continue;
    }
  }
  return null;
}

function normalizedFinding(raw: Record<string, unknown>): Finding {
  const text = (name: string): string => (typeof raw[name] === "string" ? (raw[name] as string).trim() : "");
  return {
    severity: raw["severity"] as Severity,
    file: text("file").replace(/^\.\//, ""),
    line: typeof raw["line"] === "number" ? raw["line"] : 0,
    title: text("title"),
    detail: text("detail"),
    fix: text("fix"),
    confidence: typeof raw["confidence"] === "number" ? raw["confidence"] : CONFIDENCE_DEFAULT,
  };
}

/** Surowy raport recenzenta: punkt listy kontrolnej, recenzent i niezwalidowany wynik. */
interface RawReport {
  item: ChecklistItem;
  reviewer: string;
  result: unknown;
  text?: string;
  failure?: string;
  costUsd?: number;
}

/**
 * Sprawdza wynik recenzenta względem schematu ustaleń i normalizuje go do ujednoliconej postaci;
 * wynik niezgodny nie wchodzi do werdyktu i obniża jego kompletność.
 *
 * @param raw Surowy wynik recenzenta wraz z kontekstem jego pracy.
 * @returns Znormalizowany wynik recenzenta ze stanem oceny i przyczyną braku oceny, gdy dotyczy.
 */
function parseReport(raw: RawReport): ReviewerReport {
  const base = { item: raw.item, reviewer: raw.reviewer, verdict: null, summary: "", findings: [], costUsd: raw.costUsd ?? 0 };
  if (raw.failure !== undefined) return { ...base, state: "failed", reason: raw.failure };
  const value = isRecord(raw.result) ? raw.result : jsonFromText(raw.text ?? "");
  if (!isRecord(value)) return { ...base, state: "invalid", reason: "brak wyniku strukturalnego" };
  const issues = issuesText(validateInput(FINDINGS_SCHEMA, value));
  if (issues !== "") return { ...base, state: "invalid", reason: issues };
  const findings = (value["findings"] as Record<string, unknown>[]).map(normalizedFinding);
  return { ...base, state: "ok", verdict: value["verdict"] as ReviewerReport["verdict"], summary: typeof value["summary"] === "string" ? value["summary"] : "", findings, reason: "" };
}

function titleTokens(title: string): Set<string> {
  return new Set(title.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? []);
}

function titleSimilarity(left: string, right: string): number {
  const a = titleTokens(left);
  const b = titleTokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  const shared = [...a].filter((token) => b.has(token)).length;
  return shared / (a.size + b.size - shared);
}

/**
 * Ocenia, czy dwa ustalenia opisują ten sam problem na podstawie pliku, wiersza i podobieństwa tytułu.
 *
 * @param left Pierwsze porównywane ustalenie.
 * @param right Drugie porównywane ustalenie.
 * @returns Wartość prawda, gdy ustalenia dotyczą tego samego problemu; w przeciwnym razie wartość fałsz.
 */
function sameFinding(left: Finding, right: Finding): boolean {
  if (left.file !== right.file) return false;
  const located = left.line > 0 && right.line > 0;
  if (located && left.line === right.line) return true;
  if (located && Math.abs(left.line - right.line) > LINE_DISTANCE_MAX) return false;
  return titleSimilarity(left.title, right.title) >= TITLE_SIMILARITY_MIN;
}

function absorb(target: MergedFinding, finding: Finding, item: ChecklistItem): void {
  target.reporters += 1;
  if (!target.items.includes(item)) target.items.push(item);
  if (rank(finding.severity) < rank(target.severity)) {
    target.severity = finding.severity;
    target.title = finding.title;
  }
  target.confidence = Math.max(target.confidence, finding.confidence);
  if (finding.detail.length > target.detail.length) target.detail = finding.detail;
  if (target.fix === "") target.fix = finding.fix;
  if (target.line === 0) target.line = finding.line;
}

/**
 * Łączy ustalenia z raportów recenzentów w ustalenia scalone.
 *
 * @param reports Raporty recenzentów.
 * @returns Tablica ustaleń scalonych.
 */
function mergeFindings(reports: readonly ReviewerReport[]): MergedFinding[] {
  const merged: MergedFinding[] = [];
  for (const report of reports) {
    for (const finding of report.findings) {
      const present = merged.find((item) => sameFinding(item, finding));
      if (present === undefined) merged.push({ ...finding, items: [report.item], reporters: 1, weight: 0 });
      else absorb(present, finding, report.item);
    }
  }
  for (const finding of merged) finding.weight = Math.round(PENALTY[finding.severity] * finding.confidence * (1 + CORROBORATION_BONUS * (finding.reporters - 1)) * 10) / 10;
  return merged.sort((left, right) => rank(left.severity) - rank(right.severity) || right.weight - left.weight);
}

function scoreItems(reports: readonly ReviewerReport[], findings: readonly MergedFinding[]): Partial<Record<ChecklistItem, number>> {
  const scores: Partial<Record<ChecklistItem, number>> = {};
  for (const item of ITEMS) {
    if (!reports.some((report) => report.item === item && report.state === "ok")) continue;
    const penalty = findings.filter((finding) => finding.items.includes(item)).reduce((sum, finding) => sum + finding.weight, 0);
    scores[item] = Math.max(0, Math.round(100 - penalty));
  }
  return scores;
}

function overallScore(scores: Partial<Record<ChecklistItem, number>>, weights: Readonly<Record<ChecklistItem, number>>): number {
  let total = 0;
  let weight = 0;
  for (const item of ITEMS) {
    const score = scores[item];
    if (score === undefined) continue;
    total += score * weights[item];
    weight += weights[item];
  }
  return weight === 0 ? 0 : Math.round(total / weight);
}

function decide(reports: readonly ReviewerReport[], findings: readonly MergedFinding[], score: number, missing: number, options: VerdictOptions): Decision {
  if (findings.some((finding) => finding.severity === "critical" && finding.confidence >= CRITICAL_CONFIDENCE_MIN)) return "reject";
  const blocking = findings.some((finding) => rank(finding.severity) <= rank(options.blockOn));
  if (blocking || reports.some((report) => report.verdict === "fail")) return "request_changes";
  if (missing > 0) return "incomplete";
  if (score < options.minScore) return "request_changes";
  return findings.some((finding) => finding.severity !== "info") ? "approve_with_comments" : "approve";
}

/**
 * Scala oceny recenzentów w jeden werdykt panelu, łącząc powtórzone ustalenia, ważąc je oraz
 * wyznaczając oceny punktów listy kontrolnej i rozstrzygnięcie panelu.
 *
 * @param reports Wyniki wszystkich recenzentów panelu.
 * @param options Opcje wyznaczania werdyktu.
 * @returns Werdykt panelu z rozstrzygnięciem, ocenami i scalonymi ustaleniami.
 */
function buildVerdict(reports: readonly ReviewerReport[], options: VerdictOptions): Verdict {
  const usable = reports.filter((report) => report.state === "ok");
  const findings = mergeFindings(usable);
  const itemScores = scoreItems(reports, findings);
  const score = overallScore(itemScores, options.weights);
  const missing = reports.filter((report) => report.state !== "ok").map((report) => report.item + " " + report.reviewer + ": " + report.reason);
  const counts = Object.fromEntries(SEVERITIES.map((severity) => [severity, findings.filter((finding) => finding.severity === severity).length])) as Record<Severity, number>;
  const costUsd = Math.round(reports.reduce((sum, report) => sum + report.costUsd, 0) * 100) / 100;
  return { decision: decide(usable, findings, score, missing.length, options), score, itemScores, findings, counts, reviewers: { total: reports.length, ok: usable.length }, missing, costUsd };
}

function findingLine(finding: MergedFinding, index: number): string {
  const place = finding.file === "" ? "" : " " + finding.file + (finding.line > 0 ? ":" + String(finding.line) : "");
  const corroborated = finding.reporters > 1 ? " (×" + String(finding.reporters) + ")" : "";
  const fix = finding.fix === "" ? "" : " — " + finding.fix;
  return String(index + 1) + ". [" + SEVERITY_LABELS[finding.severity] + "] " + finding.items.join("+") + place + " " + finding.title + fix + corroborated;
}

/**
 * Składa zwięzłą treść werdyktu z wierszem rozstrzygnięcia i licznikami, ocenami punktów listy kontrolnej,
 * brakami panelu oraz ustaleniami uszeregowanymi od najcięższych.
 *
 * @param id Identyfikator przedmiotu przeglądu prezentowany w nagłówku werdyktu.
 * @param verdict Werdykt panelu do przedstawienia.
 * @param findings Ustalenia prezentowane w treści; domyślnie ustalenia werdyktu.
 * @returns Tekstowa treść werdyktu.
 */
function verdictText(id: string, verdict: Verdict, findings: readonly MergedFinding[] = verdict.findings): string {
  const counts = SEVERITIES.filter((severity) => verdict.counts[severity] > 0).map((severity) => SEVERITY_LABELS[severity] + " " + String(verdict.counts[severity]));
  const head = [
    id + " " + DECISION_LABELS[verdict.decision] + " ocena " + String(verdict.score) + "/100",
    "ustalenia " + String(verdict.findings.length) + (counts.length === 0 ? "" : " (" + counts.join(", ") + ")"),
    "recenzenci " + String(verdict.reviewers.ok) + "/" + String(verdict.reviewers.total),
  ];
  if (verdict.costUsd > 0) head.push("koszt " + verdict.costUsd.toFixed(2) + " USD");
  const lines = [head.join("; ")];
  const scores = ITEMS.filter((item) => verdict.itemScores[item] !== undefined).map((item) => item + " " + String(verdict.itemScores[item]));
  if (scores.length > 0) lines.push(scores.join(" · "));
  for (const entry of verdict.missing) lines.push("BRAK OCENY " + entry);
  findings.forEach((finding, index) => lines.push(findingLine(finding, index)));
  return lines.join("\n");
}

export { parseReport, buildVerdict, verdictText, mergeFindings, sameFinding, jsonFromText, rank };
export type { Finding, ReviewerReport, MergedFinding, Verdict, VerdictOptions, Decision, RawReport };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
