// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/inspect.ts
// Responsibility:   moduł realizuje polecenia narzędzia Work, które wypisują zadania, pokazują ich stan, wyjście i wynik oraz ponownie doręczają zapisany wynik zadania bez jego uruchamiania.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułów common, output, records i settings programu zadań w tle oraz z modułu node:fs.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync } from "node:fs";
import { ToolError, hasOperatorRole, isFinished, operatorRequired } from "../../core/index.ts";
import type { ToolContext, ToolResult, WorkRecord } from "../../core/index.ts";
import { optionalHost, present, rowOf, settingsOf, workLine } from "./common.ts";
import type { Input, WorkRow } from "./common.ts";
import { compilePattern, formatCursor, parseCursor, progressPercent, readStream, shapeOutput, tailText } from "./output.ts";
import type { OutputMode, ShapeOptions } from "./output.ts";
import { fileSize, isControl, selectWork, visibleWorks, workFiles, workNumber } from "./records.ts";
import type { WorkFiles } from "./records.ts";
import type { WorkSettings } from "./settings.ts";

const PROGRESS_WINDOW = 8192;
const TAIL_WINDOW = 4096;

function matchesState(record: WorkRecord, state: unknown): boolean {
  if (state === "running") return record.state === "running";
  if (state === "queued") return record.state === "queued";
  if (state === "finished") return isFinished(record);
  return true;
}

function foldedLine(rows: readonly WorkRow[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.state, (counts.get(row.state) ?? 0) + 1);
  const detail = [...counts].map(([state, count]) => state + " " + count).join(", ");
  return "+" + rows.length + " starszych zakończonych (" + detail + "); wykaz: state=finished";
}

interface Listing {
  shown: WorkRecord[];
  folded: WorkRecord[];
}

/**
 * Dzieli zadania wykazu na pokazywane (czynne, potem zakończone od najnowszego) i zwijane do licznika. Zwijane są
 * zadania zakończone dawniej niż `listFoldS` oraz nadwyżka ponad `listFinishedMax` ostatnio zakończonych.
 */
function listing(input: Input, context: ToolContext, files: WorkFiles, settings: WorkSettings): Listing {
  const verbose = input["verbosity"] === "verbose";
  const now = context.clock.now();
  const wanted = (record: WorkRecord): boolean => record.id !== context.call.id && (verbose || !isControl(record)) && matchesState(record, input["state"]);
  const records = visibleWorks(context, files).filter((record) => wanted(record) && (input["tool"] === undefined || record.tool === input["tool"]));
  const active = records.filter((record) => !isFinished(record));
  const finished = records.filter(isFinished).sort((left, right) => (right.endedAt ?? 0) - (left.endedAt ?? 0) || workNumber(right.id) - workNumber(left.id));
  if (verbose || input["state"] === "finished") return { shown: [...active, ...finished], folded: [] };
  const recent = finished.filter((record) => now - (record.endedAt ?? now) <= settings.listFoldS * 1000).slice(0, settings.listFinishedMax);
  return { shown: [...active, ...recent], folded: finished.slice(recent.length) };
}

/** Wykaz: jeden wiersz na zadanie; starsze zakończone zwinięte do licznika, dalsza część pod kursorem. */
async function listCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const settings = settingsOf(context);
  const host = optionalHost(context);
  const files = workFiles(context);
  const { shown, folded } = listing(input, context, files, settings);
  const offset = Number.parseInt(String(input["cursor"] ?? "0"), 10) || 0;
  const limit = typeof input["limit"] === "number" ? input["limit"] : settings.listMax;
  const page = shown.slice(offset, offset + limit).map((record) => rowOf(record, files, context, host));
  const lines = page.map(workLine);
  if (host?.paused === true) lines.unshift("PAUSED: start zadań z kolejki wstrzymany");
  if (folded.length > 0) lines.push(foldedLine(folded.map((record) => rowOf(record, files, context, host))));
  if (offset + limit < shown.length) lines.push("cursor=" + (offset + limit));
  return present(input, lines.length === 0 ? "brak zadań" : lines.join("\n"), page);
}

function progressPattern(input: Input, settings: WorkSettings): RegExp | null {
  return compilePattern(input["progress_regex"] ?? settings.progressRegex, "progress_regex");
}

function statusLine(record: WorkRecord, files: WorkFiles, context: ToolContext, input: Input): { row: WorkRow; line: string } {
  const outputs = files.outputs.get(record.id) ?? [];
  const row = rowOf(record, files, context, optionalHost(context));
  const percent = isFinished(record) ? null : progressPercent(tailText(outputs, PROGRESS_WINDOW), progressPattern(input, settingsOf(context)));
  const extras = [percent === null ? "" : percent + "%", record.timer && !isFinished(record) ? "timer" : "", isFinished(record) ? "wynik " + record.chars + " zn." : ""];
  return { row, line: [workLine(row), ...extras].filter((part) => part !== "").join(" ") };
}

function verboseLines(record: WorkRecord, files: WorkFiles): string[] {
  const outputs = (files.outputs.get(record.id) ?? []).filter((file) => fileSize(file.path) > 0).map((file) => file.path);
  const lines = ["priorytet " + record.priority + (record.pids.length === 0 ? "" : "; pid " + record.pids.join(","))];
  if (record.resultPath !== "") lines.push("wynik: " + record.resultPath);
  if (outputs.length > 0) lines.push("wyjście: " + outputs.join(" "));
  return lines;
}

function statusOf(record: WorkRecord, files: WorkFiles, context: ToolContext, input: Input): { row: WorkRow; text: string } {
  const { row, line } = statusLine(record, files, context, input);
  const lines = [line];
  const outputs = files.outputs.get(record.id) ?? [];
  if (input["verbosity"] !== "quiet" && !isFinished(record) && outputs.length > 0) {
    const tail = shapeOutput(tailText(outputs, TAIL_WINDOW), "", { mode: "summary", filter: null, context: 0, dedupe: true, summaryLines: settingsOf(context).summaryLines, filterMax: 1 });
    if (tail.text !== "") lines.push(tail.text);
  }
  if (input["verbosity"] === "verbose") lines.push(...verboseLines(record, files));
  return { row, text: lines.join("\n") };
}

function selectMany(context: ToolContext, files: WorkFiles, input: Input): WorkRecord[] {
  const ids = Array.isArray(input["work_ids"]) ? (input["work_ids"] as string[]) : null;
  if (ids === null) return [selectWork(context, files, input["work_id"])];
  return ids.map((id) => selectWork(context, files, id));
}

/** Stan jednego albo wielu zadań: wiersz stanu, postęp i końcowe wiersze wyjścia zadania działającego. */
async function statusCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const files = workFiles(context, input["work_ids"] === undefined ? input["work_id"] : undefined);
  const states = selectMany(context, files, input).map((record) => statusOf(record, files, context, input));
  return present(input, states.map((state) => state.text).join("\n"), states.length === 1 ? states[0]?.row : states.map((state) => state.row));
}

function shapeOptions(input: Input, settings: WorkSettings): ShapeOptions {
  return {
    mode: (input["output"] as OutputMode | undefined) ?? "auto",
    filter: compilePattern(input["output_filter"], "output_filter"),
    context: typeof input["filter_context"] === "number" ? input["filter_context"] : 0,
    dedupe: input["dedupe_lines"] !== false,
    summaryLines: settings.summaryLines,
    filterMax: settings.filterMax,
  };
}

function resultText(record: WorkRecord, context: ToolContext, settings: WorkSettings): string {
  if (record.resultPath === "" || !existsSync(record.resultPath)) {
    if (!isFinished(record)) throw new ToolError("not_finished", "Zadanie " + record.id + " jeszcze działa; wynik zostanie doręczony samoczynnie.");
    throw new ToolError("not_found", "Brak pliku wyniku zadania " + record.id + ".");
  }
  const reserved = record.role === "operator";
  if (reserved && !hasOperatorRole(context)) throw operatorRequired("Work", context.call.command);
  const path = reserved ? record.resultPath : context.guard.check("read", record.resultPath);
  return readStream([{ path, stream: "stdout", sequence: 1 }], "stdout", 0, settings.readMaxBytes, true).text;
}

/**
 * Wyjście procesów zadania od kursora; zadanie bez procesów oddaje zapisany wynik. Pierwszy wiersz
 * niesie stan i kursor dalszego czytania, dopóki zadanie działa.
 */
async function outputCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const settings = settingsOf(context);
  const files = workFiles(context, input["work_id"]);
  const record = selectWork(context, files, input["work_id"]);
  const outputs = files.outputs.get(record.id) ?? [];
  const complete = isFinished(record);
  const cursor = parseCursor(input["cursor"]);
  const options = shapeOptions(input, settings);
  const { line } = statusLine(record, files, context, input);
  if (outputs.length === 0 && complete) {
    const stored = shapeOutput(resultText(record, context, settings), "", options);
    return present(input, [line, stored.text].filter((part) => part !== "").join("\n"), { id: record.id, state: record.state, next_cursor: null, errors: stored.errors }, stored.keep);
  }
  const out = readStream(outputs, "stdout", cursor.stdout, settings.readMaxBytes, complete);
  const err = readStream(outputs, "stderr", cursor.stderr, settings.readMaxBytes, complete);
  const shaped = shapeOutput(out.text, err.text, options);
  const next = formatCursor({ stdout: out.next, stderr: err.next });
  const head = complete ? line : line + " cursor=" + next;
  const body = shaped.text === "" && options.mode !== "none" ? "(brak nowego wyjścia)" : shaped.text;
  const parts = shaped.keep === "tail" ? [body, head] : [head, body];
  return present(input, parts.filter((part) => part !== "").join("\n"), { id: record.id, state: record.state, next_cursor: complete ? null : next, errors: shaped.errors }, shaped.keep);
}

/** Ponowne doręczenie zapisanego wyniku zadania z innym limitem, trybem albo filtrem, bez uruchamiania. */
async function resultCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const settings = settingsOf(context);
  const record = selectWork(context, workFiles(context, input["work_id"]), input["work_id"]);
  const shaped = shapeOutput(resultText(record, context, settings), "", shapeOptions(input, settings));
  return present(input, shaped.text === "" ? "(wynik pusty)" : shaped.text, { id: record.id, state: record.state, chars: record.chars, path: record.resultPath }, shaped.keep);
}

export { listCommand, statusCommand, outputCommand, resultCommand };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
