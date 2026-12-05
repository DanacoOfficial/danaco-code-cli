// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/analysis.ts
// Responsibility:   Moduł analysis.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — przebieg analizy kodu.
 *
 * Moduł wyznacza zakres analizy (cały projekt, wskazane ścieżki albo pliki zmienione względem
 * rewizji), uruchamia wykryte narzędzia analizy statycznej oraz kontrole wbudowane złożoności i
 * powtórzeń kodu, scala i porządkuje ustalenia, wydaje werdykt zależny od przyjętego progu wagi i
 * składa rekord analizy. Udostępnia też wybór ustaleń według filtra oraz prezentację analizy i jej
 * danych strukturalnych.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi oraz
 * moduły narzędzi analizy, wspólny, odcisku stanu kodu i metryk jakości programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { detectTools } from "./analyzers.ts";
import type { AnalyzerTool } from "./analyzers.ts";
import { fullOutput, plainOutput, readPolicy, seconds } from "./common.ts";
import type { VerifyPolicy } from "./common.ts";
import { codeFingerprint, manifestFiles, parseStatus } from "./fingerprint.ts";
import type { Fingerprint } from "./fingerprint.ts";
import { CHECK_KINDS, complexityFindings, describeFinding, duplicationReport, isSource, orderFindings } from "./metrics.ts";
import type { CheckKind, Finding, Severity, SourceFile } from "./metrics.ts";

const SOURCE_MAX_BYTES = 512_000;
const PATH_ARGUMENTS_MAX = 400;
const FINDINGS_STORED_MAX = 5000;
const TEST_FILE = /(^|\/)(tests?|__tests__|fixtures)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]*\.py$|_test\.(go|py)$/;

/** Trwały zapis analizy w `$DANACO_SESSION/native/verify/analyses`. */
interface AnalysisRecord {
  id: string;
  at: number;
  dir: string;
  verdict: "PASS" | "FAIL";
  counts: Record<Severity, number>;
  findings: Finding[];
  summary: string[];
  files: number;
  /** Prawda, gdy analiza objęła część projektu; taki werdykt nie zastępuje analizy pełnej. */
  scoped: boolean;
  failOn: "error" | "warning";
  fingerprint: Fingerprint;
  durationMs: number;
  notes: string[];
}

/** Typ dotyczy: żądanie analizy kodu: katalog projektu, zestaw kontroli, zakres ścieżek, ograniczenie do zmian, uwzględnienie testów, próg złożoności i poziom wagi powodujący niepowodzenie. */
interface AnalysisRequest {
  dir: string;
  checks: Set<CheckKind>;
  paths: string[];
  changedOnly: boolean;
  includeTests: boolean;
  complexityMax: number;
  failOn: "error" | "warning";
}

/** Typ dotyczy: zakres analizy: odcisk stanu projektu, analizowane pliki, znacznik ograniczenia zakresu oraz uwagi o sposobie jego ustalenia. */
interface Scope {
  fingerprint: Fingerprint;
  /** Pole dotyczy: pliki objęte analizą, względem katalogu projektu. */
  files: string[];
  scoped: boolean;
  notes: string[];
}

function toLocal(dir: string, root: string, path: string): string | null {
  const local = relative(dir, join(root, path)).split(sep).join("/");
  return local.startsWith("..") ? null : local;
}

async function changedFiles(context: ToolContext, dir: string, root: string): Promise<Set<string> | null> {
  try {
    const outcome = await context.spawn({ argv: ["git", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."], cwd: dir, timeoutMs: 60_000, env: { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" } });
    if (outcome.exitCode !== 0) return null;
    const found = new Set<string>();
    for (const path of parseStatus(fullOutput(outcome))) {
      const local = toLocal(dir, root, path);
      if (local !== null) found.add(local);
    }
    return found;
  } catch {
    return null;
  }
}

function normalizePaths(context: ToolContext, dir: string, paths: readonly string[]): string[] {
  return paths.map((path) => relative(dir, context.guard.check("read", isAbsolute(path) ? path : resolve(dir, path), dir)).split(sep).join("/")).filter((path) => path !== "");
}

/** Wyznacza pliki objęte analizą: cały projekt, wskazane ścieżki albo pliki zmienione względem rewizji. */
async function resolveScope(context: ToolContext, request: AnalysisRequest): Promise<Scope> {
  const fingerprint = await codeFingerprint(context, request.dir);
  const notes: string[] = [];
  const listed = manifestFiles(context, fingerprint);
  if (listed === null) notes.push("wykaz plików przekracza limit Operatora: kontrole wbudowane pominięte");
  let files = (listed ?? []).map((path) => toLocal(request.dir, fingerprint.root, path)).filter((path): path is string => path !== null);
  const paths = normalizePaths(context, request.dir, request.paths);
  if (paths.length > 0) files = files.filter((file) => paths.some((path) => file === path || file.startsWith(path + "/")));
  let scoped = paths.length > 0;
  if (request.changedOnly) {
    const changed = await changedFiles(context, request.dir, fingerprint.root);
    if (changed === null) notes.push("changed_only: katalog nie jest repozytorium git, analizowany jest cały zakres");
    else {
      files = files.filter((file) => changed.has(file));
      scoped = true;
    }
  }
  return { fingerprint, files, scoped, notes };
}

interface ToolOutcome {
  tool: AnalyzerTool;
  findings: Finding[];
  note: string;
}

/** Argumenty ścieżek narzędzia: `null` pomija narzędzie, pusta tablica oznacza cały projekt. */
function toolPaths(tool: AnalyzerTool, scope: Scope): string[] | null {
  if (!scope.scoped) return [];
  const own = scope.files.filter((file) => tool.extensions.includes(extname(file).toLowerCase()));
  if (own.length === 0) return null;
  return tool.acceptsPaths && own.length <= PATH_ARGUMENTS_MAX ? own : [];
}

async function runTool(context: ToolContext, dir: string, tool: AnalyzerTool, paths: readonly string[], timeoutMs: number): Promise<ToolOutcome> {
  try {
    const outcome = await context.spawn({ argv: tool.argv(paths), cwd: dir, timeoutMs, env: { NO_COLOR: "1", CI: "1" } });
    if (outcome.timedOut) return { tool, findings: [], note: tool.tool + ": przekroczono limit czasu" };
    const findings = tool.parse({ stdout: plainOutput(outcome, "stdout"), stderr: plainOutput(outcome, "stderr"), exitCode: outcome.exitCode }, dir);
    const silentFailure = findings.length === 0 && outcome.exitCode !== 0 && !(tool.check === "format" && outcome.exitCode === 1);
    return { tool, findings, note: silentFailure ? tool.tool + ": kod " + String(outcome.exitCode) + " bez ustaleń | " + outcome.stderrPath : "" };
  } catch (failure) {
    return { tool, findings: [], note: tool.tool + ": nie uruchomiono (" + (failure instanceof Error ? failure.message : String(failure)).slice(0, 120) + ")" };
  }
}

function readSources(dir: string, files: readonly string[]): SourceFile[] {
  const sources: SourceFile[] = [];
  for (const file of files) {
    if (!isSource(file)) continue;
    const path = join(dir, file);
    try {
      if (statSync(path).size > SOURCE_MAX_BYTES) continue;
      sources.push({ file, text: readFileSync(path, "utf8") });
    } catch {
      continue;
    }
  }
  return sources;
}

function builtinChecks(request: AnalysisRequest, policy: VerifyPolicy, sources: readonly SourceFile[], findings: Finding[], summary: string[]): void {
  if (request.checks.has("complexity")) {
    let highest = 0;
    let functions = 0;
    for (const source of sources) {
      const result = complexityFindings(source, request.complexityMax);
      findings.push(...result.findings);
      highest = Math.max(highest, result.highest);
      functions += result.functions;
    }
    summary.push("złożoność max " + String(highest) + " (próg " + String(request.complexityMax) + ", funkcji " + String(functions) + ")");
  }
  if (request.checks.has("duplication")) {
    const report = duplicationReport(request.includeTests ? sources : sources.filter((source) => !TEST_FILE.test(source.file)), policy.duplicationMinLines);
    findings.push(...report.findings);
    if (report.percent > policy.duplicationMaxPercent)
      findings.push({ severity: "error", check: "duplication", tool: "builtin", file: "", line: 0, column: 1, rule: "duplication-total", message: "duplikacja " + report.percent.toFixed(1) + "% > " + String(policy.duplicationMaxPercent) + "%" });
    summary.push("duplikacja " + report.percent.toFixed(1) + "% (próg " + String(policy.duplicationMaxPercent) + ")");
  }
}

function toolSummary(outcomes: readonly ToolOutcome[]): string[] {
  const labels: Record<string, string> = { lint: "lint", types: "typy", format: "format" };
  return outcomes.map((outcome) => (labels[outcome.tool.check] ?? outcome.tool.check) + " " + outcome.tool.tool + " " + String(outcome.findings.length));
}

/** Wykonuje wybrane kontrole i składa rekord analizy bez identyfikatora i czasu. */
async function analyze(context: ToolContext, request: AnalysisRequest): Promise<Omit<AnalysisRecord, "id" | "at" | "durationMs">> {
  const policy = readPolicy(context.env);
  const scope = await resolveScope(context, request);
  const notes = [...scope.notes];
  const detected = detectTools(request.dir, context.env, scope.files);
  const chosen = detected.tools.filter((tool) => request.checks.has(tool.check));
  notes.push(...detected.missing.filter((item) => request.checks.has(item.split(":")[0] as CheckKind)));
  context.emit("analiza: " + (chosen.length > 0 ? chosen.map((tool) => tool.tool).join(", ") : "kontrole wbudowane"));
  const runs: Promise<ToolOutcome>[] = [];
  for (const tool of chosen) {
    const paths = toolPaths(tool, scope);
    if (paths !== null) runs.push(runTool(context, request.dir, tool, paths, policy.commandTimeoutS * 1000));
  }
  const outcomes = await Promise.all(runs);
  const findings = outcomes.flatMap((outcome) => outcome.findings);
  const summary = toolSummary(outcomes);
  notes.push(...outcomes.map((outcome) => outcome.note).filter((note) => note !== ""));
  for (const check of ["lint", "types", "format"] as const) if (request.checks.has(check) && !outcomes.some((outcome) => outcome.tool.check === check)) notes.push(check + ": projekt nie ma skonfigurowanego narzędzia");
  builtinChecks(request, policy, readSources(request.dir, scope.files), findings, summary);
  const inScope = new Set(scope.files);
  const ordered = orderFindings(scope.scoped ? findings.filter((item) => item.file === "" || inScope.has(item.file)) : findings);
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const item of ordered) counts[item.severity] += 1;
  const failed = counts.error > 0 || (request.failOn === "warning" && counts.warning > 0);
  if (ordered.length > FINDINGS_STORED_MAX) notes.push("zapisano pierwsze " + String(FINDINGS_STORED_MAX) + " z " + String(ordered.length) + " ustaleń");
  return { dir: request.dir, verdict: failed ? "FAIL" : "PASS", counts, findings: ordered.slice(0, FINDINGS_STORED_MAX), summary, files: scope.files.length, scoped: scope.scoped, failOn: request.failOn, fingerprint: scope.fingerprint, notes };
}

/** Typ dotyczy: filtr ustaleń analizy: najniższa waga, rodzaj kontroli, plik oraz przesunięcie i limit stronicowania. */
interface FindingFilter {
  severity: Severity;
  check: CheckKind | null;
  file: string | null;
  offset: number;
  limit: number;
}

/** Wybiera z rekordu analizy ustalenia o wadze nie niższej od progu filtra oraz zgodne z filtrem rodzaju kontroli i pliku. */
function selectFindings(record: AnalysisRecord, filter: FindingFilter): Finding[] {
  const rank = ["error", "warning", "info"].indexOf(filter.severity);
  return record.findings.filter((item) => ["error", "warning", "info"].indexOf(item.severity) <= rank && (filter.check === null || item.check === filter.check) && (filter.file === null || item.file.includes(filter.file)));
}

/** Funkcja dotyczy: zwięzły opis analizy: wiersz zbiorczy z werdyktem, ustalenia według wagi i wskazanie dalszych. */
function renderAnalysis(record: AnalysisRecord, filter: FindingFilter): string {
  const counts = record.counts;
  const head = record.verdict + " " + record.id + ": błędy " + String(counts.error) + ", ostrzeżenia " + String(counts.warning) + ", informacje " + String(counts.info) + " | pliki " + String(record.files) + (record.scoped ? " (zakres częściowy)" : "");
  const lines = [head + (record.summary.length > 0 ? " | " + record.summary.join(", ") : "") + " | " + seconds(record.durationMs) + " | odcisk " + record.fingerprint.id];
  const chosen = selectFindings(record, filter);
  for (const item of chosen.slice(filter.offset, filter.offset + filter.limit)) lines.push(describeFinding(item));
  const rest = chosen.length - filter.offset - filter.limit;
  if (rest > 0) lines.push("+" + String(rest) + " dalszych: CodeAnalyze action=show analysis_id=" + record.id + " offset=" + String(filter.offset + filter.limit));
  for (const note of record.notes) lines.push("uwaga: " + note);
  return lines.join("\n");
}

/** Funkcja dotyczy: dane strukturalne analizy dołączane do wyniku narzędzia dla odbiorcy maszynowego. */
function analysisData(record: AnalysisRecord): Record<string, unknown> {
  return { analysis_id: record.id, verdict: record.verdict, counts: record.counts, files: record.files, scoped: record.scoped, fingerprint: record.fingerprint.id, duration_ms: record.durationMs };
}

export { CHECK_KINDS, analyze, resolveScope, renderAnalysis, analysisData, selectFindings, toolPaths };
export type { AnalysisRecord, AnalysisRequest, FindingFilter, Scope };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
