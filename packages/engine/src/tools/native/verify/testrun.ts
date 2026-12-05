// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/testrun.ts
// Responsibility:   Moduł testrun.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — narzędzie uruchamiania testów.
 *
 * Moduł definiuje narzędzie `TestRun` Code CLI: uruchamia testy projektu z automatycznym wykryciem
 * frameworka albo z własnym wierszem poleceń, zapisuje przebieg w sesji oraz doręcza wynik
 * strukturalny z licznikami, czasem i treścią awarii. Udostępnia polecenia uruchomienia testów,
 * ponowienia wyłącznie testów nieudanych wskazanego przebiegu, prezentacji zapisanego przebiegu
 * oraz wykazu przebiegów sesji.
 *
 * Zależności: warstwa rdzenia narzędzi, moduły wspólne, definicji frameworków oraz wykonania i
 * prezentacji przebiegów testów programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { PATH_PROPERTY, POOL, headLines, listRecords, optionalNumber, optionalString, projectDir, requireRecord, targetList } from "./common.ts";
import { FRAMEWORKS } from "./frameworks.ts";
import type { FrameworkId } from "./frameworks.ts";
import { RUNS, caseLabel, duration, executeRun, headline, projectHistory, renderRun, runData } from "./runner.ts";
import type { RunRecord } from "./runner.ts";

const FAILURES_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 0, maximum: 200, description: "Liczba awarii pokazanych z treścią. Domyślnie 5." };
const TIMEOUT_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 1, maximum: 86_400, description: "Limit czasu procesu testów w sekundach, najwyżej limit Operatora; po nim proces jest kończony. Domyślnie limit Operatora (1800)." };
const RUN_ID_PROPERTY: JsonSchemaProperty = { type: "string", pattern: "^run-[0-9]+$", description: "Identyfikator przebiegu. Domyślnie ostatni przebieg sesji." };
const MESSAGE_LINES_PROPERTY: JsonSchemaProperty = { type: "integer", minimum: 1, maximum: 200, description: "Liczba wierszy treści jednej awarii. Domyślnie 6." };

function renderOptions(input: Record<string, unknown>): { failures: number; slowest: number; messageLines: number } {
  return { failures: optionalNumber(input["failures"]) ?? 5, slowest: optionalNumber(input["slowest"]) ?? 0, messageLines: optionalNumber(input["message_lines"]) ?? 6 };
}

function result(record: RunRecord, input: Record<string, unknown>): ToolResult {
  return { text: renderRun(record, renderOptions(input)), isError: record.status !== "pass", data: runData(record), exitCode: record.exitCode };
}

async function run(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const command = optionalString(input["command"]) ?? null;
  const framework = (optionalString(input["framework"]) ?? "auto") as FrameworkId | "auto";
  if (framework === "custom" && command === null) throw new ToolError("invalid_argument", "framework=custom wymaga parametru command.");
  const record = await executeRun(context, {
    dir: projectDir(context, input["path"]),
    framework: framework === "auto" ? null : framework,
    targets: targetList(input["targets"]),
    filter: optionalString(input["filter"]) ?? null,
    bail: input["bail"] === true,
    only: [],
    command,
    timeoutS: optionalNumber(input["timeout_s"]),
    coverage: false,
    rerunOf: null,
    input,
  });
  return result(record, input);
}

/** Najnowszy przebieg z awariami, których nie objęło żadne kolejne ponowienie; przebieg ponowiony zastępuje jego ponowienie. */
function lastFailed(context: ToolContext, dir: string): RunRecord {
  const superseded = new Set<string>();
  for (const item of projectHistory(context, dir)) {
    if (item.rerunOf !== null) superseded.add(item.rerunOf);
    if (!superseded.has(item.id) && item.counts.failed > 0) return item;
  }
  throw new ToolError("not_found", "Brak przebiegu z awariami dla " + dir + ".");
}

async function failed(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const id = optionalString(input["run_id"]);
  const source = id === undefined ? lastFailed(context, projectDir(context, input["path"])) : requireRecord<RunRecord>(context, RUNS, id, "przebiegu");
  const only = source.cases.filter((item) => item.status === "fail");
  if (only.length === 0) return { text: source.id + ": brak nieudanych testów do ponowienia", data: { run_id: source.id, failed: [] } };
  const record = await executeRun(context, {
    dir: projectDir(context, source.dir),
    framework: source.framework,
    targets: [],
    filter: null,
    bail: false,
    only,
    command: source.framework === "custom" ? (source.argv[2] ?? null) : null,
    timeoutS: optionalNumber(input["timeout_s"]),
    coverage: false,
    rerunOf: source.id,
    input,
  });
  const still = record.cases.filter((item) => item.status === "fail").length;
  const text = "ponowiono " + String(only.length) + " z " + source.id + ": nadal nieudane " + String(still) + "\n" + renderRun(record, renderOptions(input));
  return { text, isError: record.status !== "pass", data: { ...runData(record), rerun_of: source.id }, exitCode: record.exitCode };
}

async function show(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const record = requireRecord<RunRecord>(context, RUNS, optionalString(input["run_id"]), "przebiegu");
  const status = optionalString(input["status"]) ?? "fail";
  const needle = optionalString(input["test"])?.toLowerCase();
  const options = renderOptions(input);
  const chosen = record.cases.filter((item) => (status === "all" || item.status === status) && (needle === undefined || caseLabel(item).toLowerCase().includes(needle)));
  const lines = [headline(record), "polecenie: " + record.argv.join(" ")];
  for (const item of chosen.slice(0, Math.max(options.failures, 1) * 4)) {
    lines.push(item.status.toUpperCase() + " " + caseLabel(item) + duration(item));
    if (item.message !== "") lines.push(headLines(item.message, options.messageLines));
  }
  if (chosen.length === 0) lines.push("brak przypadków o statusie " + status + (needle === undefined ? "" : " pasujących do „" + needle + "”"));
  lines.push("wyjście: " + record.outputPath);
  return { text: lines.join("\n"), data: { ...runData(record), shown: chosen.length } };
}

async function list(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const records = listRecords<RunRecord>(context, RUNS).slice(0, optionalNumber(input["limit"]) ?? 10);
  if (records.length === 0) return { text: "brak przebiegów testów w tej sesji", data: { runs: [] } };
  const lines = records.map((item) => headline(item) + (item.rerunOf === null ? "" : " | ponowienie " + item.rerunOf) + " | " + item.dir);
  return { text: lines.join("\n"), data: { runs: records.map((item) => runData(item)) } };
}

/** Parametry treści awarii; polecenie `list` ich nie przyjmuje, bo wykaz przebiegów nie pokazuje awarii. */
const RENDER_PROPERTIES = { failures: FAILURES_PROPERTY, message_lines: MESSAGE_LINES_PROPERTY };

/** Definicja narzędzia `TestRun` z poleceniami uruchomienia, ponowienia awarii, prezentacji i wykazu przebiegów. */
const testRun = defineCommandTool({
  name: "TestRun",
  title: "Uruchomienie testów",
  description:
    "Uruchamia testy projektu z wykryciem frameworka (bun, vitest, jest, npm, pytest, go, cargo albo własne polecenie) i doręcza wynik strukturalny: liczniki, czas, treść awarii, regresje i naprawy względem wcześniejszych przebiegów sesji oraz odcisk stanu kodu. Wynik jest doręczany samoczynnie po zakończeniu procesu.",
  sideEffects: "exec",
  pool: POOL,
  defaultCommand: "run",
  commands: {
    run: {
      description: "uruchamia testy i zapisuje przebieg",
      properties: {
        path: PATH_PROPERTY,
        framework: { type: "string", enum: ["auto", ...FRAMEWORKS], description: "Framework testów; auto wykrywa go po plikach projektu. Domyślnie auto." },
        targets: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Pliki, katalogi albo pakiety testów przekazane frameworkowi. Domyślnie cały projekt." },
        filter: { type: "string", minLength: 1, description: "Wzorzec nazwy testu w składni frameworka (-t, -k, -run). Domyślnie brak." },
        bail: { type: "boolean", description: "Przerywa przebieg po pierwszej awarii. Domyślnie false." },
        command: { type: "string", minLength: 1, maxLength: 4000, description: "Własny wiersz poleceń testów (framework custom); wyjście TAP albo wiersze (pass)/(fail) dają liczniki. Domyślnie brak." },
        timeout_s: TIMEOUT_PROPERTY,
        slowest: { type: "integer", minimum: 0, maximum: 50, description: "Liczba najwolniejszych testów w wyniku. Domyślnie 0." },
        ...RENDER_PROPERTIES,
      },
      run,
    },
    failed: {
      description: "ponawia wyłącznie nieudane testy wskazanego przebiegu",
      properties: { run_id: RUN_ID_PROPERTY, path: PATH_PROPERTY, timeout_s: TIMEOUT_PROPERTY, ...RENDER_PROPERTIES },
      run: failed,
    },
    show: {
      description: "pokazuje zapisany przebieg i treść wybranych przypadków",
      sideEffects: "read",
      control: true,
      properties: {
        run_id: RUN_ID_PROPERTY,
        test: { type: "string", minLength: 1, description: "Fragment nazwy albo pliku przypadku. Domyślnie wszystkie." },
        status: { type: "string", enum: ["fail", "pass", "skip", "all"], description: "Status pokazywanych przypadków. Domyślnie fail." },
        ...RENDER_PROPERTIES,
      },
      run: show,
    },
    list: {
      description: "wykaz przebiegów sesji od najnowszego",
      sideEffects: "read",
      control: true,
      properties: { limit: { type: "integer", minimum: 1, maximum: 100, description: "Liczba przebiegów. Domyślnie 10." } },
      run: list,
    },
  },
});

export { testRun };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
