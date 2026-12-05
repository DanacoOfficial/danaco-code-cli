// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/runner.ts
// Responsibility:   Moduł runner.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — wykonanie i prezentacja przebiegów testów.
 *
 * Moduł wykonuje przebieg testów jednego projektu: wybiera framework, buduje plan uruchomienia,
 * żąda zgody, uruchamia proces w zadaniu w tle z raportowaniem postępu, parsuje przypadki testowe,
 * wylicza liczniki i status, porównuje wynik z historią przebiegów sesji w celu wykrycia regresji i
 * napraw oraz trwale zapisuje rekord przebiegu. Udostępnia też funkcje prezentacji przebiegu i
 * przygotowania jego danych strukturalnych.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi,
 * moduł kontroli bezpieczeństwa oraz moduły wspólny, odcisku stanu kodu i definicji frameworków
 * programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, cleanOutput } from "../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../core/index.ts";
import { sha256 } from "../safety/index.ts";
import { AREA, checkCommandLine, headLines, plainOutput, listRecords, readPolicy, recordId, requirePermission, saveRecord, seconds } from "./common.ts";
import { codeFingerprint } from "./fingerprint.ts";
import type { Fingerprint } from "./fingerprint.ts";
import { buildPlan, detectFrameworks, parseCases } from "./frameworks.ts";
import type { FrameworkId, TestCase } from "./frameworks.ts";

/** To nazwa rodzaju rekordów sesji przechowujących zapisane przebiegi testów. */
const RUNS = "runs";
const MESSAGE_MAX = 4000;
const HISTORY_DEPTH = 20;

/** To stan zakończonego przebiegu testów: zaliczony, niezaliczony albo zakończony błędem uruchomienia. */
type RunStatus = "pass" | "fail" | "error";

/** To liczniki przypadków przebiegu testów: zaliczone, niezaliczone, pominięte i razem. */
interface RunCounts {
  passed: number;
  failed: number;
  skipped: number;
  total: number;
}

/** Trwały zapis jednego przebiegu testów w `$DANACO_SESSION/native/verify/runs`. */
interface RunRecord {
  id: string;
  at: number;
  dir: string;
  framework: FrameworkId;
  argv: string[];
  exitCode: number | null;
  timedOut: boolean;
  stopped: boolean;
  durationMs: number;
  status: RunStatus;
  counts: RunCounts;
  cases: TestCase[];
  fingerprint: Fingerprint;
  outputPath: string;
  errorPath: string;
  outputSha: string;
  /** Koniec wyjścia procesu, gdy przebieg nie dał przypadków z treścią awarii. */
  tail: string;
  /** Przebieg, z którym porównano najwięcej przypadków, albo `null`. */
  comparedWith: string | null;
  regressions: string[];
  fixed: string[];
  rerunOf: string | null;
  coverageFile: string | null;
  notes: string[];
}

/** To żądanie przebiegu testów: katalog, framework, cele, filtr, zatrzymanie po błędzie, przypadki do ponowienia, polecenie własne, limit czasu i pomiar pokrycia. */
interface RunRequest {
  dir: string;
  framework: FrameworkId | null;
  targets: string[];
  filter: string | null;
  bail: boolean;
  only: TestCase[];
  command: string | null;
  timeoutS: number | undefined;
  coverage: boolean;
  rerunOf: string | null;
  input: Record<string, unknown>;
}

function chooseFramework(request: RunRequest, notes: string[]): FrameworkId {
  if (request.command !== null) return "custom";
  if (request.framework !== null) return request.framework;
  const found = detectFrameworks(request.dir);
  const first = found[0];
  if (first === undefined)
    throw new ToolError("framework_not_found", "Nie wykryto frameworka testów w " + request.dir + ".", "Podaj framework albo command.");
  if (found.length > 1) notes.push("wykryto także: " + found.slice(1).join(", "));
  return first;
}

/** Zlicza przypadki testowe według statusu i zwraca komplet liczników przebiegu. */
function countCases(cases: readonly TestCase[]): RunCounts {
  const counts: RunCounts = { passed: 0, failed: 0, skipped: 0, total: cases.length };
  for (const item of cases) {
    if (item.status === "pass") counts.passed += 1;
    else if (item.status === "fail") counts.failed += 1;
    else counts.skipped += 1;
  }
  return counts;
}

function runStatus(outcome: SpawnOutcome, counts: RunCounts): RunStatus {
  if (outcome.timedOut || outcome.stopped) return "error";
  if (counts.failed > 0) return "fail";
  if (outcome.exitCode !== 0) return counts.total === 0 ? "error" : "fail";
  return "pass";
}

/** Porównuje przypadki z ostatnim wcześniejszym wynikiem każdego z nich w tym samym projekcie. */
function compareWithHistory(record: RunRecord, history: readonly RunRecord[]): void {
  const hits = new Map<string, number>();
  for (const item of record.cases) {
    for (const earlier of history) {
      const before = earlier.cases.find((other) => other.id === item.id);
      if (before === undefined) continue;
      hits.set(earlier.id, (hits.get(earlier.id) ?? 0) + 1);
      if (before.status === "pass" && item.status === "fail") record.regressions.push(item.id);
      if (before.status === "fail" && item.status === "pass") record.fixed.push(item.id);
      break;
    }
  }
  let best = 0;
  for (const [id, count] of hits) {
    if (count > best) {
      best = count;
      record.comparedWith = id;
    }
  }
}

function progressReporter(context: ToolContext): (stream: "stdout" | "stderr", line: string) => void {
  let passed = 0;
  let failed = 0;
  let reported = 0;
  return (_stream, line) => {
    if (/^\(fail\)|"Action":"fail"|\bFAILED\b|^not ok\b/.test(line)) failed += 1;
    else if (/^\(pass\)|"Action":"pass"|\.\.\. ok$|^ok \d|\bPASSED\b/.test(line)) passed += 1;
    else return;
    if (passed + failed - reported < 20 && failed === 0) return;
    reported = passed + failed;
    context.emit("testy: " + String(passed) + " ok, " + String(failed) + " fail");
  };
}

function reportsDirectory(context: ToolContext): string {
  const directory = join(context.session.area(AREA), "reports");
  mkdirSync(directory, { recursive: true });
  return directory;
}

/** To historia przebiegów testów danego projektu w sesji, od najnowszego, ograniczona do przyjętej głębokości. */
function projectHistory(context: ToolContext, dir: string): RunRecord[] {
  return listRecords<RunRecord>(context, RUNS).filter((item) => item.dir === dir).slice(0, HISTORY_DEPTH);
}

/**
 * Uruchamia testy jednego projektu i zapisuje rekord przebiegu. Wywołanie działa w zadaniu w tle;
 * postęp trafia do zdarzeń stanu przez `context.emit`.
 */
async function executeRun(context: ToolContext, request: RunRequest): Promise<RunRecord> {
  const policy = readPolicy(context.env);
  const notes: string[] = [];
  const framework = chooseFramework(request, notes);
  if (request.command !== null) checkCommandLine(context, request.command, request.dir);
  const id = recordId("run", context);
  const reports = reportsDirectory(context);
  const plan = buildPlan({
    framework,
    dir: request.dir,
    env: context.env,
    targets: request.targets,
    filter: request.filter,
    bail: request.bail,
    only: request.only,
    report: join(reports, id + (framework === "jest" ? ".json" : ".xml")),
    coverage: request.coverage ? join(reports, id + (framework === "pytest" || framework === "go" || framework === "cargo" ? ".coverage" : "-coverage")) : null,
    command: request.command,
  });
  notes.push(...plan.notes);
  await requirePermission(context, "exec", request.input, plan.argv.join(" "));
  context.emit("uruchamianie: " + plan.argv.slice(0, 3).join(" "));
  const timeoutS = Math.min(request.timeoutS ?? policy.testTimeoutS, policy.testTimeoutS);
  const [outcome, fingerprint] = await Promise.all([
    context.spawn({ argv: plan.argv, cwd: request.dir, timeoutMs: timeoutS * 1000, env: { CI: "1", NO_COLOR: "1", ...plan.env }, onLine: progressReporter(context) }),
    codeFingerprint(context, request.dir),
  ]);
  const output = plainOutput(outcome, "stdout") + "\n" + plainOutput(outcome, "stderr");
  const report = plan.report !== null && existsSync(plan.report) ? readFileSync(plan.report, "utf8") : null;
  const cases = selectedCases(parseCases(framework, request.dir, output, report), request.only).map((item) => ({ ...item, message: item.message.slice(0, MESSAGE_MAX) }));
  const counts = countCases(cases);
  if (outcome.timedOut) notes.push("przekroczono limit czasu " + String(timeoutS) + " s");
  const record: RunRecord = {
    id,
    at: context.clock.now(),
    dir: request.dir,
    framework,
    argv: plan.argv,
    exitCode: outcome.exitCode,
    timedOut: outcome.timedOut,
    stopped: outcome.stopped,
    durationMs: Math.round(outcome.durationMs),
    status: runStatus(outcome, counts),
    counts,
    cases,
    fingerprint,
    outputPath: outcome.stdoutPath,
    errorPath: outcome.stderrPath,
    outputSha: sha256(output),
    tail: outcome.exitCode !== 0 && counts.failed === 0 ? outputTail(output) : "",
    comparedWith: null,
    regressions: [],
    fixed: [],
    rerunOf: request.rerunOf,
    coverageFile: plan.coverageFile !== null && existsSync(plan.coverageFile) ? plan.coverageFile : null,
    notes,
  };
  compareWithHistory(record, projectHistory(context, request.dir));
  saveRecord(context, RUNS, id, record);
  context.audit({ event: "test_run", run: id, framework, status: record.status, failed: counts.failed, fingerprint: fingerprint.id });
  return record;
}

/** Przy ponowieniu frameworki zgłaszają przypadki spoza wyboru jako pominięte; takie wpisy są odrzucane. */
function selectedCases(cases: TestCase[], only: readonly TestCase[]): TestCase[] {
  if (only.length === 0) return cases;
  const wanted = new Set(only.map((item) => item.id));
  return cases.filter((item) => item.status !== "skip" || wanted.has(item.id));
}

/** Czas przypadku w nawiasie; czasy poniżej 10 ms są pomijane jako nieistotne. */
function duration(item: TestCase): string {
  return item.ms >= 10 ? " (" + seconds(item.ms) + ")" : "";
}

function outputTail(output: string): string {
  const lines = cleanOutput(output).split("\n").filter((line) => line.trim() !== "");
  return lines.slice(-12).join("\n");
}

/** To czytelna etykieta przypadku testowego złożona z pliku, grupy i nazwy. */
function caseLabel(item: TestCase): string {
  return [item.file, item.group, item.name].filter((part) => part !== "").join(" > ");
}

function labelsOf(record: RunRecord, ids: readonly string[], limit: number): string {
  const labels = ids.slice(0, limit).map((id) => {
    const found = record.cases.find((item) => item.id === id);
    return found === undefined ? id : caseLabel(found);
  });
  return labels.join("; ") + (ids.length > limit ? "; +" + String(ids.length - limit) : "");
}

/** To jednowierszowe podsumowanie przebiegu: status, framework, liczniki, czas, kod wyjścia i odcisk stanu kodu. */
function headline(record: RunRecord): string {
  const counts = record.counts;
  const tally = counts.total === 0 ? "liczniki nieznane" : String(counts.passed) + " ok, " + String(counts.failed) + " fail, " + String(counts.skipped) + " skip";
  const exit = record.timedOut ? "limit czasu" : record.stopped ? "zatrzymano" : "kod " + String(record.exitCode);
  return record.status.toUpperCase() + " " + record.id + " " + record.framework + ": " + tally + " w " + seconds(record.durationMs) + " | " + exit + " | odcisk " + record.fingerprint.id;
}

/** To opcje opisu przebiegu: liczba pokazywanych awarii, liczba najwolniejszych przypadków i liczba wierszy komunikatu. */
interface RenderOptions {
  failures: number;
  slowest: number;
  messageLines: number;
}

/** To zwięzły opis przebiegu: wiersz zbiorczy, regresje, awarie z treścią i polecenie ponowienia. */
function renderRun(record: RunRecord, options: RenderOptions): string {
  const lines = [headline(record)];
  if (record.regressions.length > 0) lines.push("REGRESJE (" + String(record.regressions.length) + ") względem " + String(record.comparedWith) + ": " + labelsOf(record, record.regressions, 5));
  if (record.fixed.length > 0) lines.push("naprawione (" + String(record.fixed.length) + "): " + labelsOf(record, record.fixed, 5));
  const failed = record.cases.filter((item) => item.status === "fail");
  for (const item of failed.slice(0, options.failures)) {
    lines.push("FAIL " + caseLabel(item) + duration(item));
    if (item.message !== "") lines.push(headLines(item.message, options.messageLines));
  }
  if (failed.length > options.failures) lines.push("+" + String(failed.length - options.failures) + " dalszych awarii: TestRun action=show run_id=" + record.id);
  if (failed.length > 0) lines.push("ponowienie nieudanych: TestRun action=failed run_id=" + record.id);
  if (record.tail !== "") lines.push(headLines(record.tail, 12));
  if (record.status !== "pass" && failed.length === 0) lines.push("wyjście: " + record.outputPath + " | błędy: " + record.errorPath);
  if (options.slowest > 0) {
    const slow = [...record.cases].sort((left, right) => right.ms - left.ms).slice(0, options.slowest).filter((item) => item.ms > 0);
    if (slow.length > 0) lines.push("najwolniejsze: " + slow.map((item) => caseLabel(item) + " " + seconds(item.ms)).join("; "));
  }
  for (const note of record.notes) lines.push("uwaga: " + note);
  return lines.join("\n");
}

/** To dane strukturalne przebiegu dołączane do wyniku narzędzia dla odbiorcy maszynowego. */
function runData(record: RunRecord): Record<string, unknown> {
  return {
    run_id: record.id,
    status: record.status,
    framework: record.framework,
    counts: record.counts,
    duration_ms: record.durationMs,
    exit_code: record.exitCode,
    fingerprint: record.fingerprint.id,
    regressions: record.regressions,
    fixed: record.fixed,
    failed: record.cases.filter((item) => item.status === "fail").map((item) => item.id),
    output_path: record.outputPath,
  };
}

export { RUNS, executeRun, renderRun, runData, headline, caseLabel, duration, selectedCases, countCases, compareWithHistory, projectHistory };
export type { RunRecord, RunRequest, RunCounts, RunStatus, RenderOptions };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
