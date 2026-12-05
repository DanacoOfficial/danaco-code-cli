// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/testgate.ts
// Responsibility:   Moduł testgate.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — kontrola jakości (kontrola).
 *
 * Moduł definiuje narzędzie `TestGate` Code CLI: porównuje pokrycie testami oraz wyniki testów,
 * audytu podatności zależności i analizy kodu z progami polityki jakości i wydaje werdykt
 * `PASS`, `FAIL` albo `INCOMPLETE` wraz z wykazem przekroczeń. Progi polityki można w wywołaniu
 * wyłącznie zaostrzyć. Werdykt wraz z danymi wejściowymi jest trwale zapisywany w sesji.
 *
 * Zależności: warstwa rdzenia narzędzi, moduły wspólne, pokrycia, audytu zależności, odcisku stanu
 * kodu, definicji frameworków oraz wykonania przebiegów testów programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { PATH_PROPERTY, POOL, listRecords, optionalNumber, optionalString, percent, projectDir, readPolicy, recordId, requireRecord, saveRecord, strings, targetList } from "./common.ts";
import type { VerifyPolicy } from "./common.ts";
import { criticalFiles, fileDrops, filePercent, parseCoverage, totalsOf } from "./coverage.ts";
import type { CoverageTotals, FileCoverage } from "./coverage.ts";
import { auditDependencies, reachesLevel } from "./dependencies.ts";
import type { AuditOutcome, Vulnerability } from "./dependencies.ts";
import { codeFingerprint } from "./fingerprint.ts";
import { FRAMEWORKS } from "./frameworks.ts";
import type { FrameworkId } from "./frameworks.ts";
import { RUNS, executeRun, projectHistory } from "./runner.ts";
import type { RunRecord } from "./runner.ts";

/** To nazwa rodzaju rekordów sesji przechowujących werdykty kontroli jakości. */
const GATES = "gates";
/** To nazwa rodzaju rekordów sesji przechowujących podsumowania analiz kodu. */
const ANALYSES = "analyses";
const CHECKS = ["tests", "coverage", "critical", "regression", "vulnerabilities", "analysis"] as const;

type CheckName = (typeof CHECKS)[number];
/** To werdykt bramki jakości testów: zaliczona, niezaliczona albo niepełna. */
type Verdict = "PASS" | "FAIL" | "INCOMPLETE";

interface Thresholds {
  coverage: number;
  critical: number;
  regression: number;
  vulnerability: string;
  criticalPaths: string[];
}

/** Trwały zapis werdyktu bramki w `$DANACO_SESSION/native/verify/gates`. */
interface GateRecord {
  id: string;
  at: number;
  dir: string;
  verdict: Verdict;
  exceedances: string[];
  /** To kontrole niewykonane albo pominięte, z przyczyną. */
  incomplete: string[];
  summary: string[];
  thresholds: Thresholds;
  coverage: CoverageTotals | null;
  critical: CoverageTotals | null;
  files: FileCoverage[];
  baseline: { source: string; percent: number } | null;
  vulnerabilities: Vulnerability[];
  runId: string | null;
  fingerprint: string;
  notes: string[];
}

interface AnalysisSummary {
  id: string;
  dir: string;
  verdict: "PASS" | "FAIL";
  scoped?: boolean;
  fingerprint: { id: string };
}

interface GateState {
  record: GateRecord;
  policy: VerifyPolicy;
  checks: Set<CheckName>;
}

/** Progi wywołania: agent może próg polityki Operatora podnieść, nigdy obniżyć. */
function thresholds(input: Record<string, unknown>, policy: VerifyPolicy): Thresholds {
  const coverage = optionalNumber(input["min_coverage"]) ?? policy.coverageMin;
  const critical = optionalNumber(input["min_critical"]) ?? policy.coverageCriticalMin;
  if (coverage < policy.coverageMin || critical < policy.coverageCriticalMin)
    throw new ToolError("policy_violation", "Próg pokrycia nie może być niższy niż w polityce Operatora (" + String(policy.coverageMin) + "% ogólne, " + String(policy.coverageCriticalMin) + "% krytyczne).");
  return { coverage, critical, regression: policy.regressionMax, vulnerability: policy.vulnerabilityLevel, criticalPaths: [...policy.criticalPaths, ...strings(input["critical"])] };
}

function selectedChecks(input: Record<string, unknown>, record: GateRecord): Set<CheckName> {
  const chosen = strings(input["checks"]) as CheckName[];
  if (chosen.length === 0) return new Set(CHECKS);
  for (const name of CHECKS) if (!chosen.includes(name)) record.incomplete.push(name + " (pominięte w wywołaniu)");
  return new Set(chosen);
}

function readCoverageFile(context: ToolContext, dir: string, raw: string): FileCoverage[] {
  const path = context.guard.check("read", isAbsolute(raw) ? raw : resolve(dir, raw), dir);
  if (!existsSync(path)) throw new ToolError("not_found", "Raport pokrycia nie istnieje: " + path);
  return parseCoverage(readFileSync(path, "utf8"), dir);
}

/** Przebieg wykonany przez samą bramkę (`own`) jest przyjmowany także wtedy, gdy testy zmieniły pliki projektu. */
function checkTests(state: GateState, run: RunRecord | null, own: boolean): void {
  if (!state.checks.has("tests")) return;
  const record = state.record;
  const current = run !== null && run.fingerprint.id === record.fingerprint;
  if (run === null || (!own && !current)) {
    record.incomplete.push("tests (brak przebiegu testów dla bieżącego kodu: TestRun)");
    return;
  }
  if (!current) record.notes.push("testy zmieniły pliki projektu w trakcie przebiegu (odcisk " + run.fingerprint.id + " → " + record.fingerprint + ")");
  record.runId = run.id;
  record.summary.push("testy " + String(run.counts.passed) + " ok, " + String(run.counts.failed) + " fail");
  if (run.status !== "pass") record.exceedances.push("testy: " + (run.counts.failed > 0 ? String(run.counts.failed) + " nieudanych" : "przebieg zakończony błędem") + " (" + run.id + ")");
}

function checkCoverage(state: GateState, files: FileCoverage[] | null, reason: string): void {
  const record = state.record;
  if (files === null || files.length === 0) {
    for (const name of ["coverage", "critical", "regression"] as const) if (state.checks.has(name)) record.incomplete.push(name + " (" + reason + ")");
    return;
  }
  record.files = files;
  record.coverage = totalsOf(files);
  if (state.checks.has("coverage")) {
    record.summary.push("pokrycie " + percent(record.coverage.percent) + " (próg " + String(record.thresholds.coverage) + ")");
    if (record.coverage.percent < record.thresholds.coverage) record.exceedances.push("pokrycie ogólne " + percent(record.coverage.percent) + " < " + String(record.thresholds.coverage) + "%");
  }
  if (state.checks.has("critical")) checkCritical(record, files);
}

function checkCritical(record: GateRecord, files: readonly FileCoverage[]): void {
  const chosen = criticalFiles(files, record.thresholds.criticalPaths);
  if (chosen.length === 0) {
    record.notes.push(record.thresholds.criticalPaths.length === 0 ? "krytyczne: brak wskazanych ścieżek (parametr critical albo polityka Operatora)" : "krytyczne: żaden plik raportu nie pasuje do wzorców");
    return;
  }
  record.critical = totalsOf(chosen);
  record.summary.push("krytyczne " + percent(record.critical.percent) + " (próg " + String(record.thresholds.critical) + ")");
  if (record.critical.percent >= record.thresholds.critical) return;
  const weak = chosen.filter((file) => filePercent(file) < record.thresholds.critical).sort((left, right) => filePercent(left) - filePercent(right));
  const listed = weak.slice(0, 5).map((file) => file.file + " " + percent(filePercent(file)));
  record.exceedances.push("pokrycie krytyczne " + percent(record.critical.percent) + " < " + String(record.thresholds.critical) + "%: " + listed.join(", "));
}

function baselineOf(context: ToolContext, dir: string, input: Record<string, unknown>): { source: string; files: FileCoverage[] } | null {
  const file = optionalString(input["baseline_file"]);
  if (file !== undefined) return { source: file, files: readCoverageFile(context, dir, file) };
  const earlier = listRecords<GateRecord>(context, GATES).filter((item) => item.dir === dir && item.coverage !== null);
  let best: GateRecord | null = null;
  for (const item of earlier) if (best === null || (item.coverage?.percent ?? 0) > (best.coverage?.percent ?? 0)) best = item;
  return best === null ? null : { source: best.id, files: best.files };
}

function checkRegression(state: GateState, baseline: { source: string; files: FileCoverage[] } | null): void {
  const record = state.record;
  if (!state.checks.has("regression") || record.coverage === null) return;
  if (baseline === null) {
    record.notes.push("regresja: brak punktu odniesienia (pierwsza kontrola sesji; baseline_file podaje raport gałęzi głównej)");
    return;
  }
  const before = totalsOf(baseline.files).percent;
  const drop = Math.round((before - record.coverage.percent) * 100) / 100;
  record.baseline = { source: baseline.source, percent: before };
  record.summary.push("regresja " + (drop > 0 ? "−" + drop.toFixed(1) : "0.0") + " pkt (limit " + String(record.thresholds.regression) + ")");
  if (drop > record.thresholds.regression)
    record.exceedances.push("regresja pokrycia " + drop.toFixed(1) + " pkt > " + String(record.thresholds.regression) + " pkt (" + percent(before) + " → " + percent(record.coverage.percent) + ", " + baseline.source + ")");
  const drops = fileDrops(record.files, baseline.files, record.thresholds.regression).slice(0, 5);
  if (drops.length > 0) record.notes.push("spadki plików: " + drops.map((item) => item.file + " " + percent(item.before) + " → " + percent(item.after)).join(", "));
}

function checkVulnerabilities(state: GateState, audits: readonly AuditOutcome[] | null): void {
  const record = state.record;
  if (!state.checks.has("vulnerabilities") || audits === null) return;
  if (audits.length === 0) {
    record.notes.push("podatności: brak plików blokad zależności");
    return;
  }
  for (const audit of audits) if (audit.status !== "ok") record.incomplete.push("vulnerabilities (" + audit.tool + ": " + audit.note + ")");
  record.vulnerabilities = audits.flatMap((audit) => audit.vulnerabilities);
  const serious = record.vulnerabilities.filter((item) => reachesLevel(item.severity, state.policy.vulnerabilityLevel));
  record.summary.push("podatności " + String(serious.length) + " (≥" + state.policy.vulnerabilityLevel + "), wszystkich " + String(record.vulnerabilities.length));
  for (const item of serious.slice(0, 8)) record.exceedances.push("podatność " + item.severity + " " + item.package + " " + item.id + " " + item.title);
  if (serious.length > 8) record.exceedances.push("+" + String(serious.length - 8) + " dalszych podatności (TestGate action=show gate_id=" + record.id + ")");
}

function checkAnalysis(state: GateState, context: ToolContext): void {
  const record = state.record;
  if (!state.checks.has("analysis")) return;
  const analysis = listRecords<AnalysisSummary>(context, ANALYSES).find((item) => item.dir === record.dir && item.scoped !== true && item.fingerprint.id === record.fingerprint);
  if (analysis === undefined) {
    record.incomplete.push("analysis (brak pełnej analizy dla bieżącego kodu: CodeAnalyze)");
    return;
  }
  record.summary.push("analiza " + analysis.verdict);
  if (analysis.verdict === "FAIL") record.exceedances.push("analiza kodu: werdykt FAIL (" + analysis.id + ")");
}

function weakest(files: readonly FileCoverage[], count: number): string {
  const sorted = files.filter((file) => file.found > 0).sort((left, right) => filePercent(left) - filePercent(right) || right.found - left.found);
  return sorted.slice(0, count).map((file) => file.file + " " + percent(filePercent(file)) + " (" + String(file.hit) + "/" + String(file.found) + ")").join("; ");
}

function renderGate(record: GateRecord, weakCount: number): string {
  const head = record.verdict + " " + record.id + ": przekroczeń " + String(record.exceedances.length) + (record.summary.length > 0 ? " | " + record.summary.join(" | ") : "") + " | odcisk " + record.fingerprint;
  const lines = [head];
  for (const item of record.exceedances) lines.push("PRZEKROCZENIE: " + item);
  if (record.incomplete.length > 0) lines.push("niesprawdzone: " + record.incomplete.join("; "));
  if (weakCount > 0 && record.files.length > 0 && record.verdict !== "PASS") lines.push("najsłabsze pliki: " + weakest(record.files, weakCount));
  for (const note of record.notes) lines.push("uwaga: " + note);
  return lines.join("\n");
}

function gateData(record: GateRecord): Record<string, unknown> {
  return {
    gate_id: record.id,
    verdict: record.verdict,
    exceedances: record.exceedances,
    incomplete: record.incomplete,
    coverage: record.coverage?.percent ?? null,
    critical: record.critical?.percent ?? null,
    baseline: record.baseline,
    vulnerabilities: record.vulnerabilities.length,
    run_id: record.runId,
    fingerprint: record.fingerprint,
  };
}

interface CoverageSource {
  files: FileCoverage[] | null;
  reason: string;
  run: RunRecord | null;
  /** Prawda, gdy przebieg testów wykonała ta kontrola. */
  own: boolean;
}

async function coverageSource(context: ToolContext, dir: string, input: Record<string, unknown>, needed: boolean): Promise<CoverageSource> {
  const file = optionalString(input["coverage_file"]);
  if (file !== undefined) return { files: readCoverageFile(context, dir, file), reason: "raport pokrycia jest pusty", run: projectHistory(context, dir)[0] ?? null, own: false };
  if (!needed) return { files: null, reason: "pominięte", run: projectHistory(context, dir)[0] ?? null, own: false };
  const framework = (optionalString(input["framework"]) ?? "auto") as FrameworkId | "auto";
  const command = optionalString(input["command"]) ?? null;
  if (framework === "custom" && command === null) throw new ToolError("invalid_argument", "framework=custom wymaga parametru command.");
  const run = await executeRun(context, {
    dir,
    framework: framework === "auto" ? null : framework,
    targets: targetList(input["targets"]),
    filter: null,
    bail: false,
    only: [],
    command,
    timeoutS: optionalNumber(input["timeout_s"]),
    coverage: true,
    rerunOf: null,
    input,
  });
  if (run.coverageFile === null) return { files: null, reason: "framework " + run.framework + " nie zapisał raportu pokrycia: podaj coverage_file", run, own: true };
  return { files: parseCoverage(readFileSync(run.coverageFile, "utf8"), dir), reason: "raport pokrycia jest pusty", run, own: true };
}

async function check(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const policy = readPolicy(context.env);
  const dir = projectDir(context, input["path"]);
  const record: GateRecord = {
    id: recordId("gate", context),
    at: context.clock.now(),
    dir,
    verdict: "PASS",
    exceedances: [],
    incomplete: [],
    summary: [],
    thresholds: thresholds(input, policy),
    coverage: null,
    critical: null,
    files: [],
    baseline: null,
    vulnerabilities: [],
    runId: null,
    fingerprint: "",
    notes: [],
  };
  const state: GateState = { record, policy, checks: selectedChecks(input, record) };
  const needsCoverage = state.checks.has("coverage") || state.checks.has("critical") || state.checks.has("regression") || state.checks.has("tests");
  context.emit("kontrola: testy z pokryciem i audyt zależności");
  const [source, audits] = await Promise.all([coverageSource(context, dir, input, needsCoverage), state.checks.has("vulnerabilities") ? auditDependencies(context, dir) : Promise.resolve(null)]);
  record.fingerprint = (await codeFingerprint(context, dir)).id;
  checkTests(state, source.run, source.own);
  checkCoverage(state, source.files, source.reason);
  checkRegression(state, baselineOf(context, dir, input));
  checkVulnerabilities(state, audits);
  checkAnalysis(state, context);
  record.verdict = record.exceedances.length > 0 ? "FAIL" : record.incomplete.length > 0 ? "INCOMPLETE" : "PASS";
  saveRecord(context, GATES, record.id, record);
  context.audit({ event: "test_gate", gate: record.id, verdict: record.verdict, exceedances: record.exceedances.length, fingerprint: record.fingerprint });
  const isError = record.verdict === "FAIL" || (record.verdict === "INCOMPLETE" && policy.gateStrict);
  return { text: renderGate(record, optionalNumber(input["weakest"]) ?? 5), isError, data: gateData(record), exitCode: null };
}

async function showPolicy(_input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const policy = readPolicy(context.env);
  const lines = [
    "pokrycie ogólne ≥ " + String(policy.coverageMin) + "% | krytyczne ≥ " + String(policy.coverageCriticalMin) + "% | regresja ≤ " + String(policy.regressionMax) + " pkt | podatności < " + policy.vulnerabilityLevel,
    "ścieżki krytyczne: " + (policy.criticalPaths.length > 0 ? policy.criticalPaths.join(", ") : "brak (parametr critical)"),
    "kontrola niewykonana " + (policy.gateStrict ? "jest błędem bramki" : "nie jest błędem bramki") + " | złożoność ≤ " + String(policy.complexityMax) + " | duplikacja ≤ " + String(policy.duplicationMaxPercent) + "%",
  ];
  return { text: lines.join("\n"), data: policy };
}

async function show(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const record = requireRecord<GateRecord>(context, GATES, optionalString(input["gate_id"]), "bramki");
  const lines = [renderGate(record, optionalNumber(input["weakest"]) ?? 10)];
  for (const item of record.vulnerabilities) lines.push("podatność " + item.severity + " " + item.package + " " + item.id + " " + item.title);
  return { text: lines.join("\n"), data: gateData(record) };
}

const WEAKEST_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 0, maximum: 100, description: "Liczba plików o najniższym pokryciu w wyniku. Domyślnie 5 (show: 10)." };

/** To definicja narzędzia `TestGate` z poleceniami wydania werdyktu, prezentacji polityki oraz zapisanego werdyktu. */
const testGate = defineCommandTool({
  name: "TestGate",
  title: "Kontrola jakości",
  description:
    "Porównuje pokrycie testami i kontrole jakości z progami polityki Operatora (pokrycie ogólne 80%, ścieżki krytyczne 90%, regresja pokrycia ponad 2 punkty, podatności zależności, wynik testów i analizy kodu) i doręcza werdykt PASS, FAIL albo INCOMPLETE z wykazem przekroczeń. Progi można w wywołaniu wyłącznie zaostrzyć.",
  sideEffects: "exec",
  pool: POOL,
  defaultCommand: "check",
  commands: {
    check: {
      description: "uruchamia testy z pokryciem i audyt zależności, potem wydaje werdykt",
      properties: {
        path: PATH_PROPERTY,
        framework: { type: "string", enum: ["auto", ...FRAMEWORKS], description: "Framework testów; auto wykrywa go po plikach projektu. Domyślnie auto." },
        targets: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Pliki, katalogi albo pakiety testów. Domyślnie cały projekt." },
        command: { type: "string", minLength: 1, maxLength: 4000, description: "Własny wiersz poleceń testów (framework custom, wymagany przy nim); wyjście TAP albo wiersze (pass)/(fail) dają liczniki. Domyślnie brak." },
        coverage_file: { type: "string", minLength: 1, description: "Gotowy raport pokrycia (LCOV, Cobertura XML, profil Go) zamiast przebiegu testów. Domyślnie brak (testy są uruchamiane)." },
        baseline_file: { type: "string", minLength: 1, description: "Raport pokrycia punktu odniesienia dla kontroli regresji. Domyślnie najwyższe pokrycie wcześniejszych bramek sesji." },
        critical: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 100, description: "Wzorce glob ścieżek krytycznych dodane do ścieżek polityki Operatora. Domyślnie brak." },
        min_coverage: { type: "number", minimum: 0, maximum: 100, description: "Próg pokrycia ogólnego w procentach, nie niższy niż w polityce. Domyślnie próg polityki (80)." },
        min_critical: { type: "number", minimum: 0, maximum: 100, description: "Próg pokrycia ścieżek krytycznych w procentach, nie niższy niż w polityce. Domyślnie próg polityki (90)." },
        checks: { type: "array", items: { type: "string", enum: [...CHECKS] }, maxItems: 6, description: "Kontrole do wykonania; pominięte są wykazane jako niesprawdzone. Domyślnie wszystkie." },
        timeout_s: { type: "integer", minimum: 1, maximum: 86_400, description: "Limit czasu procesu testów w sekundach, najwyżej limit Operatora. Domyślnie limit Operatora (1800)." },
        weakest: WEAKEST_PROPERTY,
      },
      run: check,
    },
    policy: { description: "pokazuje obowiązujące progi polityki Operatora", sideEffects: "read", control: true, run: showPolicy },
    show: {
      description: "pokazuje zapisany werdykt z pełnym wykazem podatności",
      sideEffects: "read",
      control: true,
      properties: { gate_id: { type: "string", pattern: "^gate-[0-9]+$", description: "Identyfikator bramki. Domyślnie ostatnia kontrola sesji." }, weakest: WEAKEST_PROPERTY },
      run: show,
    },
  },
});

export { testGate, GATES, ANALYSES, RUNS };
export type { GateRecord, Verdict };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
