// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/analyze.ts
// Responsibility:   Moduł analyze.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — narzędzie analizy kodu.
 *
 * Moduł definiuje narzędzie `CodeAnalyze` Code CLI: analizuje kod narzędziami analizy statycznej
 * projektu oraz kontrolami wbudowanymi złożoności i powtórzeń, wydaje werdykt `PASS` albo `FAIL`
 * z uporządkowanymi ustaleniami i trwale zapisuje analizę w sesji. Udostępnia polecenia analizy,
 * prezentacji zapisanej analizy, wykazu wykrytych narzędzi oraz formatowania plików w dwóch krokach
 * — podglądu różnic i wykonania z możliwością cofnięcia.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi,
 * moduł kontroli bezpieczeństwa oraz moduły przebiegu analizy, narzędzi analizy, wspólny i metryk
 * jakości programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { checkSyntax, contextRunner, describeProblem, diffStat, newProblems, openSafety, unifiedDiff } from "../safety/index.ts";
import { CHECK_KINDS, analysisData, analyze, renderAnalysis, resolveScope, toolPaths } from "./analysis.ts";
import type { AnalysisRecord, AnalysisRequest, Scope } from "./analysis.ts";
import { detectTools } from "./analyzers.ts";
import type { AnalyzerTool } from "./analyzers.ts";
import { PATH_PROPERTY, POOL, fullOutput, headLines, plainOutput, optionalNumber, optionalString, projectDir, readPolicy, recordId, requirePermission, requireRecord, saveRecord, strings } from "./common.ts";
import type { CheckKind, Severity } from "./metrics.ts";

/** Nazwa rodzaju rekordów sesji przechowujących zapisane analizy kodu. */
const ANALYSES = "analyses";
const TOOL = "CodeAnalyze";
const FORMAT_TIMEOUT_MS = 60_000;
const FORMAT_PARALLEL = 6;

const PATHS_PROPERTY: JsonSchemaProperty = { type: "array", items: { type: "string", minLength: 1 }, maxItems: 500, description: "Pliki i katalogi objęte operacją, względem katalogu projektu. Domyślnie cały projekt." };
const CHANGED_PROPERTY: JsonSchemaProperty = { type: "boolean", description: "Ogranicza zakres do plików zmienionych i nowych względem ostatniej rewizji git. Domyślnie false." };
const SEVERITY_PROPERTY: JsonSchemaProperty = { type: "string", enum: ["error", "warning", "info"], description: "Najniższa waga pokazywanych ustaleń. Domyślnie warning." };
const MAX_FINDINGS_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 0, maximum: 500, description: "Liczba ustaleń w wyniku; pełny wykaz zostaje w rekordzie analizy. Domyślnie 15." };

function request(input: Record<string, unknown>, context: ToolContext): AnalysisRequest {
  const policy = readPolicy(context.env);
  const complexityMax = optionalNumber(input["complexity_max"]) ?? policy.complexityMax;
  if (complexityMax > policy.complexityMax) throw new ToolError("policy_violation", "Próg złożoności nie może być wyższy niż w polityce Operatora (" + String(policy.complexityMax) + ").");
  const failOn = policy.analyzeFailOn === "warning" ? "warning" : ((optionalString(input["fail_on"]) ?? "error") as "error" | "warning");
  const checks = strings(input["checks"]) as CheckKind[];
  return {
    dir: projectDir(context, input["path"]),
    checks: new Set(checks.length > 0 ? checks : CHECK_KINDS),
    paths: strings(input["paths"]),
    changedOnly: input["changed_only"] === true,
    includeTests: input["include_tests"] === true,
    complexityMax,
    failOn,
  };
}

function filterOf(input: Record<string, unknown>): { severity: Severity; check: CheckKind | null; file: string | null; offset: number; limit: number } {
  return {
    severity: (optionalString(input["min_severity"]) ?? "warning") as Severity,
    check: (optionalString(input["check"]) ?? null) as CheckKind | null,
    file: optionalString(input["file"]) ?? null,
    offset: optionalNumber(input["offset"]) ?? 0,
    limit: optionalNumber(input["max_findings"]) ?? 15,
  };
}

async function check(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const started = context.clock.monotonicNow();
  const result = await analyze(context, request(input, context));
  const record: AnalysisRecord = { ...result, id: recordId("an", context), at: context.clock.now(), durationMs: Math.round(context.clock.monotonicNow() - started) };
  saveRecord(context, ANALYSES, record.id, record);
  context.audit({ event: "code_analyze", analysis: record.id, verdict: record.verdict, errors: record.counts.error, fingerprint: record.fingerprint.id });
  return { text: renderAnalysis(record, filterOf(input)), isError: record.verdict === "FAIL", data: analysisData(record), exitCode: null };
}

async function show(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const record = requireRecord<AnalysisRecord>(context, ANALYSES, optionalString(input["analysis_id"]), "analizy");
  return { text: renderAnalysis(record, filterOf(input)), data: analysisData(record) };
}

async function listTools(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const analysisRequest = request(input, context);
  const scope = await resolveScope(context, analysisRequest);
  const detected = detectTools(analysisRequest.dir, context.env, scope.files);
  const lines = detected.tools.map((tool) => tool.check + ": " + tool.tool + (tool.stdinArgv === undefined ? "" : " (formatuje pliki)") + " | " + tool.argv([]).join(" "));
  lines.push("complexity, duplication: kontrole wbudowane", ...detected.missing);
  return { text: "pliki " + String(scope.files.length) + "\n" + lines.join("\n"), data: { tools: detected.tools.map((tool) => ({ check: tool.check, tool: tool.tool })), missing: detected.missing } };
}

interface FormatItem {
  file: string;
  tool: string;
}

interface FormatPayload {
  dir: string;
  items: FormatItem[];
}

interface FormattedFile extends FormatItem {
  path: string;
  before: string;
  after: string;
}

function formatters(context: ToolContext, dir: string, files: readonly string[]): AnalyzerTool[] {
  return detectTools(dir, context.env, files).tools.filter((tool) => tool.check === "format" && tool.stdinArgv !== undefined);
}

/** Pliki wymagające formatowania według trybu kontrolnego narzędzi formatujących projektu. */
async function unformatted(context: ToolContext, dir: string, scope: Scope): Promise<{ items: FormatItem[]; notes: string[] }> {
  const items: FormatItem[] = [];
  const notes: string[] = [];
  const known = new Set(scope.files);
  for (const tool of formatters(context, dir, scope.files)) {
    const paths = toolPaths(tool, scope);
    if (paths === null) continue;
    const outcome = await context.spawn({ argv: tool.argv(paths), cwd: dir, timeoutMs: readPolicy(context.env).commandTimeoutS * 1000, env: { NO_COLOR: "1", CI: "1" } });
    const found = tool.parse({ stdout: plainOutput(outcome, "stdout"), stderr: plainOutput(outcome, "stderr"), exitCode: outcome.exitCode }, dir);
    if (found.length === 0 && outcome.exitCode !== 0 && outcome.exitCode !== 1) notes.push(tool.tool + ": kod " + String(outcome.exitCode) + " | " + outcome.stderrPath);
    for (const item of found) if (known.has(item.file) && !items.some((other) => other.file === item.file)) items.push({ file: item.file, tool: tool.tool });
  }
  return { items, notes };
}

async function formatOne(context: ToolContext, dir: string, tool: AnalyzerTool, item: FormatItem): Promise<FormattedFile> {
  const path = context.guard.check("write", join(dir, item.file), dir);
  const before = readFileSync(path, "utf8");
  const argv = (tool.stdinArgv as (file: string) => string[])(item.file);
  const outcome = await context.spawn({ argv, cwd: dir, stdin: before, timeoutMs: FORMAT_TIMEOUT_MS, env: { NO_COLOR: "1" } });
  if (outcome.exitCode !== 0) throw new ToolError("format_failed", item.tool + " nie sformatował " + item.file + ": " + fullOutput(outcome, "stderr").trim().split("\n")[0]);
  return { ...item, path, before, after: fullOutput(outcome, "stdout") };
}

/** Wyznacza nową treść plików przez standardowe wejście narzędzia, bez zapisu na dysku. */
async function formatContents(context: ToolContext, dir: string, items: readonly FormatItem[]): Promise<FormattedFile[]> {
  const tools = new Map(formatters(context, dir, items.map((item) => item.file)).map((tool) => [tool.tool, tool]));
  const done: FormattedFile[] = [];
  for (let start = 0; start < items.length; start += FORMAT_PARALLEL) {
    const batch = items.slice(start, start + FORMAT_PARALLEL).map((item) => {
      const tool = tools.get(item.tool);
      if (tool === undefined) throw new ToolError("format_failed", "Narzędzie " + item.tool + " nie jest już dostępne w projekcie.");
      return formatOne(context, dir, tool, item);
    });
    done.push(...(await Promise.all(batch)));
    context.emit("formatowanie: " + String(done.length) + "/" + String(items.length));
  }
  return done.filter((file) => file.after !== file.before);
}

function tallyTools(files: readonly FormatItem[]): string {
  const counts = new Map<string, number>();
  for (const file of files) counts.set(file.tool, (counts.get(file.tool) ?? 0) + 1);
  return [...counts.entries()].map(([tool, count]) => tool + " " + String(count)).join(", ");
}

function totalStat(files: readonly FormattedFile[]): string {
  let added = 0;
  let removed = 0;
  for (const file of files) {
    const stat = diffStat(file.before, file.after);
    added += stat.added;
    removed += stat.removed;
  }
  return "+" + String(added) + " −" + String(removed);
}

async function formatPreview(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const analysisRequest = request(input, context);
  const dir = analysisRequest.dir;
  const scope = await resolveScope(context, analysisRequest);
  if (formatters(context, dir, scope.files).length === 0) return { text: "brak narzędzia formatującego w projekcie (prettier, biome, ruff, gofmt, rustfmt)", isError: true, data: { files: [] } };
  const pending = await unformatted(context, dir, scope);
  const files = await formatContents(context, dir, pending.items);
  if (files.length === 0) return { text: ["bez zmian: formatowanie zgodne w " + String(scope.files.length) + " plikach", ...pending.notes.map((note) => "uwaga: " + note)].join("\n"), data: { files: [] } };
  const payload: FormatPayload = { dir, items: files.map((file) => ({ file: file.file, tool: file.tool })) };
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "format", summary: "formatowanie " + String(files.length) + " plików", files: files.map((file) => file.path), payload });
  const lines = ["PODGLĄD " + plan.id + ": do sformatowania plików " + String(files.length) + " (" + tallyTools(files) + "), " + totalStat(files)];
  for (const file of files.slice(0, 20)) {
    const stat = diffStat(file.before, file.after);
    lines.push(file.file + " +" + String(stat.added) + " −" + String(stat.removed));
  }
  if (files.length > 20) lines.push("+" + String(files.length - 20) + " dalszych plików");
  const sample = files[0] as FormattedFile;
  lines.push("próbka różnic:", headLines(unifiedDiff(sample.before, sample.after, sample.file, 1), optionalNumber(input["sample_lines"]) ?? 12, ""));
  lines.push("wykonanie: CodeAnalyze action=format plan_id=" + plan.id);
  return { text: lines.join("\n"), data: { plan_id: plan.id, files: files.map((file) => file.file) } };
}

/** Odrzuca formatowanie, które wprowadziłoby nowy błąd składni; kontrola działa na treści w pamięci. */
async function rejectBrokenSyntax(context: ToolContext, files: readonly FormattedFile[]): Promise<void> {
  const runner = contextRunner(context);
  const broken: string[] = [];
  for (const file of files) {
    const fresh = newProblems(await checkSyntax(file.path, file.before, runner), await checkSyntax(file.path, file.after, runner));
    for (const problem of fresh.slice(0, 3)) broken.push(describeProblem(file.file, problem));
  }
  if (broken.length > 0) throw new ToolError("format_rejected", "Formatowanie wprowadziłoby nowe błędy składni; żaden plik nie został zmieniony:\n" + broken.join("\n"));
}

async function formatApply(input: Record<string, unknown>, context: ToolContext, planId: string): Promise<ToolResult> {
  const safety = openSafety(context);
  const plan = safety.plans.redeem<FormatPayload>(planId, TOOL);
  const files = await formatContents(context, plan.payload.dir, plan.payload.items);
  if (files.length === 0) return { text: "bez zmian: pliki planu " + plan.id + " są już sformatowane", data: { operation: null, files: [] } };
  await rejectBrokenSyntax(context, files);
  await requirePermission(context, "write", input, files.map((file) => file.path).join(", "));
  const observation = safety.changes.observe(files.map((file) => file.path), { tool: TOOL, summary: "formatowanie " + String(files.length) + " plików (" + tallyTools(files) + ")" });
  try {
    for (const file of files) writeFileSync(file.path, file.after);
  } catch (failure) {
    const partial = observation.finish();
    if (partial !== null) safety.changes.undo({ kind: "operation", id: partial.id }, { force: true, tool: TOOL });
    throw new ToolError("format_failed", "Zapis przerwany, zmiany wycofano: " + (failure instanceof Error ? failure.message : String(failure)));
  }
  const operation = observation.finish();
  const id = operation?.id ?? "bez operacji";
  const text = id + " sformatowano plików " + String(files.length) + " (" + tallyTools(files) + "), " + totalStat(files) + (operation === null ? "" : " | cofnięcie: Undo action=operation operation_id=" + operation.id);
  return { text, data: { operation: operation?.id ?? null, files: files.map((file) => file.file) } };
}

async function format(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const planId = optionalString(input["plan_id"]);
  return planId === undefined ? formatPreview(input, context) : formatApply(input, context, planId);
}

/** Definicja narzędzia `CodeAnalyze` z poleceniami analizy, prezentacji analizy, wykazu narzędzi oraz formatowania plików. */
const codeAnalyze = defineCommandTool({
  name: TOOL,
  title: "Analiza kodu",
  description:
    "Analizuje kod narzędziami projektu (linter, kontrola typów, formatowanie: biome, eslint, tsc, prettier, ruff, mypy, go vet, gofmt, clippy, rustfmt) oraz kontrolami wbudowanymi złożoności cyklomatycznej i duplikacji. Doręcza werdykt bramki PASS albo FAIL i ustalenia bez powtórzeń, posortowane według wagi. Polecenie format zmienia pliki w dwóch krokach: podgląd z identyfikatorem planu, potem wykonanie z migawką i możliwością cofnięcia.",
  sideEffects: "exec",
  pool: POOL,
  defaultCommand: "check",
  commands: {
    check: {
      description: "uruchamia kontrole i zapisuje analizę z werdyktem",
      properties: {
        path: PATH_PROPERTY,
        paths: PATHS_PROPERTY,
        changed_only: CHANGED_PROPERTY,
        checks: { type: "array", items: { type: "string", enum: [...CHECK_KINDS] }, maxItems: 5, description: "Kontrole do wykonania. Domyślnie wszystkie." },
        include_tests: { type: "boolean", description: "Obejmuje pliki testów kontrolą duplikacji. Domyślnie false." },
        complexity_max: { type: "integer", minimum: 1, maximum: 1000, description: "Próg złożoności cyklomatycznej funkcji, nie wyższy niż w polityce Operatora. Domyślnie próg polityki (15)." },
        fail_on: { type: "string", enum: ["error", "warning"], description: "Najniższa waga ustalenia dająca werdykt FAIL; polityka Operatora może wymusić warning. Domyślnie error." },
        min_severity: SEVERITY_PROPERTY,
        max_findings: MAX_FINDINGS_PROPERTY,
      },
      run: check,
    },
    show: {
      description: "pokazuje ustalenia zapisanej analizy z filtrem i przesunięciem",
      sideEffects: "read",
      control: true,
      properties: {
        analysis_id: { type: "string", pattern: "^an-[0-9]+$", description: "Identyfikator analizy. Domyślnie ostatnia analiza sesji." },
        check: { type: "string", enum: [...CHECK_KINDS], description: "Rodzaj kontroli pokazywanych ustaleń. Domyślnie wszystkie." },
        file: { type: "string", minLength: 1, description: "Fragment ścieżki pliku ustaleń. Domyślnie wszystkie pliki." },
        offset: { type: "integer", minimum: 0, description: "Liczba pominiętych ustaleń od początku wykazu. Domyślnie 0." },
        min_severity: SEVERITY_PROPERTY,
        max_findings: MAX_FINDINGS_PROPERTY,
      },
      run: show,
    },
    format: {
      description: "formatuje pliki narzędziem projektu: bez plan_id podgląd, z plan_id wykonanie",
      sideEffects: "write",
      properties: {
        path: PATH_PROPERTY,
        paths: PATHS_PROPERTY,
        changed_only: CHANGED_PROPERTY,
        plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; plan traci ważność po zmianie plików. Domyślnie brak (podgląd)." },
        sample_lines: { type: "integer", minimum: 1, maximum: 200, description: "Liczba wierszy próbki różnic w podglądzie. Domyślnie 12." },
      },
      run: format,
    },
    tools: {
      description: "wykaz narzędzi analizy wykrytych w projekcie, bez uruchamiania",
      sideEffects: "read",
      properties: { path: PATH_PROPERTY, paths: PATHS_PROPERTY, changed_only: CHANGED_PROPERTY },
      run: listTools,
    },
  },
});

export { codeAnalyze, ANALYSES };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
