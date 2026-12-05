// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/records.ts
// Responsibility:   moduł odczytuje pliki zadań z katalogu sesji, wyznacza numery, kody stanu, wiek i czas ostatniego wyjścia zadań oraz wybiera zadania widoczne dla wywołującego.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ToolError, WORK_DIRECTORY, isFinished } from "../../core/index.ts";
import type { ToolContext, WorkRecord } from "../../core/index.ts";

/** To nazwa strumienia wyjścia procesu zadania. */
type StreamName = "stdout" | "stderr";
/** Kod stanu zadania pokazywany w wykazach: działa, w kolejce, ukończone, błąd, zatrzymane, utracone albo bez wyjścia. */
type StateCode = "RUN" | "QUEUE" | "DONE" | "FAIL" | "STOP" | "LOST" | "STALL";

/** To plik wyjścia jednego procesu zadania: ścieżka, strumień i numer kolejny procesu. */
interface OutputFile {
  path: string;
  stream: StreamName;
  sequence: number;
}

/** To pliki katalogu zadań z jednego odczytu katalogu: istniejące stany i pliki wyjścia według zadania. */
interface WorkFiles {
  directory: string;
  states: Set<string>;
  outputs: Map<string, OutputFile[]>;
}

/** Nazwy narzędzi sterujących zadaniami; ich własne zadania nie podlegają sterowaniu zbiorczemu. */
const CONTROL_TOOLS: ReadonlySet<string> = new Set(["Work", "Monitor"]);
/** To wzorzec identyfikatora zadania w postaci work-N. */
const WORK_ID = "^work-[0-9]+$";
const STATE_FILE = /^(work-\d+)\.json$/;
const OUTPUT_FILE = /^(work-\d+)\.(\d+)\.(stdout|stderr)$/;
const CODES: Record<WorkRecord["state"], StateCode> = { queued: "QUEUE", running: "RUN", done: "DONE", error: "FAIL", stopped: "STOP", lost: "LOST" };

/**
 * Wydobywa numer porządkowy z identyfikatora zadania w postaci work-N.
 *
 * @param id Identyfikator zadania.
 * @returns Numer zadania.
 */
function workNumber(id: string): number {
  return Number.parseInt(id.replace(/^work-/, ""), 10);
}

/**
 * Odczytuje katalog zadań i grupuje jego pliki według stanów i wyjścia zadań.
 *
 * @param directory Katalog zadań w katalogu sesji.
 * @returns Pliki zadań: istniejące stany i pliki wyjścia według zadania.
 */
function scanWorkFiles(directory: string): WorkFiles {
  const files: WorkFiles = { directory, states: new Set(), outputs: new Map() };
  let names: string[] = [];
  try {
    names = readdirSync(directory);
  } catch {
    return files;
  }
  for (const name of names) {
    const state = STATE_FILE.exec(name);
    if (state !== null) files.states.add(state[1] ?? "");
    const output = OUTPUT_FILE.exec(name);
    if (output === null) continue;
    const id = output[1] ?? "";
    const entry: OutputFile = { path: join(directory, name), sequence: Number(output[2]), stream: output[3] === "stderr" ? "stderr" : "stdout" };
    files.outputs.set(id, [...(files.outputs.get(id) ?? []), entry]);
  }
  for (const list of files.outputs.values()) list.sort((left, right) => left.sequence - right.sequence || right.stream.localeCompare(left.stream));
  return files;
}

/** Pliki jednego zadania bez odczytu całego katalogu: numery procesów są kolejne, więc wystarcza sprawdzenie nazw. */
function scanOneWork(directory: string, id: string): WorkFiles {
  const files: WorkFiles = { directory, states: new Set(), outputs: new Map() };
  if (existsSync(join(directory, id + ".json"))) files.states.add(id);
  const outputs: OutputFile[] = [];
  for (let sequence = 0; ; sequence += 1) {
    const found = (["stdout", "stderr"] as const).map((stream) => ({ path: join(directory, id + "." + sequence + "." + stream), stream, sequence })).filter((file) => existsSync(file.path));
    outputs.push(...found);
    if (found.length === 0 && sequence > 0) break;
  }
  if (outputs.length > 0) files.outputs.set(id, outputs);
  return files;
}

/** To pliki katalogu zadań; ze wskazanym zadaniem tylko jego pliki. */
function workFiles(context: ToolContext, id?: unknown): WorkFiles {
  const directory = context.session.path(WORK_DIRECTORY);
  return typeof id === "string" ? scanOneWork(directory, id) : scanWorkFiles(directory);
}

/**
 * Zwraca rozmiar pliku.
 *
 * @param path Ścieżka pliku.
 * @returns Rozmiar w bajtach albo zero, gdy pliku nie można odczytać.
 */
function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** Czas ostatniego zapisu wyjścia zadania; `null`, gdy zadanie nie ma plików wyjścia. */
function lastOutputAt(outputs: readonly OutputFile[]): number | null {
  let latest: number | null = null;
  for (const file of outputs) {
    try {
      latest = Math.max(latest ?? 0, statSync(file.path).mtimeMs);
    } catch {
      continue;
    }
  }
  return latest;
}

/**
 * Wyznacza kod stanu zadania, rozróżniając zadanie działające od zadania bez wyjścia przez zadany czas.
 *
 * @param record Rekord zadania.
 * @param outputs Pliki wyjścia zadania.
 * @param now Bieżący czas w milisekundach.
 * @param stallS Czas bez wyjścia w sekundach, po którym działające zadanie otrzymuje kod STALL.
 * @returns Kod stanu zadania.
 */
function stateCode(record: WorkRecord, outputs: readonly OutputFile[], now: number, stallS: number): StateCode {
  if (record.state !== "running") return CODES[record.state];
  const written = lastOutputAt(outputs);
  return written !== null && now - written > stallS * 1000 ? "STALL" : "RUN";
}

/** To wiek zadania: czas pracy zakończonego albo działającego, czas oczekiwania zadania w kolejce. */
function ageMs(record: WorkRecord, now: number): number {
  const start = record.startedAt ?? record.acceptedAt;
  return Math.max(0, (isFinished(record) ? (record.endedAt ?? now) : now) - start);
}

/**
 * Zapisuje czas trwania w skróconej postaci, na przykład „4.5s” albo „12s”.
 *
 * @param ms Czas trwania w milisekundach.
 * @returns Skrócony zapis czasu trwania.
 */
function shortDuration(ms: number): string {
  if (ms < 10_000) return (ms / 1000).toFixed(1).replace(/\.0$/, "") + "s";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m" + (seconds % 60 === 0 ? "" : (seconds % 60) + "s");
  return Math.floor(seconds / 3600) + "h" + Math.floor((seconds % 3600) / 60) + "m";
}

/** Rekord zakończonego zadania z pliku stanu; `undefined`, gdy pliku nie da się odczytać albo zadanie nie jest zakończone. */
function storedRecord(files: WorkFiles, id: string): WorkRecord | undefined {
  try {
    const record = JSON.parse(readFileSync(join(files.directory, id + ".json"), "utf8")) as WorkRecord;
    return record.id === id && isFinished(record) ? record : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Zadania rejestru rdzenia z pominięciem tych, których plik stanu przeniesiono do kosza sesji. Zadanie usunięte
 * z pamięci rdzenia po `purge`, którego pliki przywróciło Undo, wraca do wykazu z pliku stanu.
 */
function visibleWorks(context: ToolContext, files: WorkFiles): WorkRecord[] {
  const known = context.work.list().filter((record) => files.states.has(record.id));
  if (known.length === files.states.size) return known;
  const ids = new Set(known.map((record) => record.id));
  const restored = [...files.states].filter((id) => !ids.has(id)).flatMap((id) => storedRecord(files, id) ?? []);
  return restored.length === 0 ? known : [...known, ...restored].sort((left, right) => workNumber(left.id) - workNumber(right.id));
}

/**
 * Rozstrzyga, czy zadanie należy do narzędzia sterującego zadaniami.
 *
 * @param record Rekord zadania.
 * @returns `true`, gdy zadanie utworzyło narzędzie Work albo Monitor.
 */
function isControl(record: WorkRecord): boolean {
  return CONTROL_TOOLS.has(record.tool);
}

/** To zadanie wskazane albo ostatnie zadanie niebędące wywołaniem narzędzia sterującego. */
function selectWork(context: ToolContext, files: WorkFiles, id: unknown): WorkRecord {
  if (typeof id === "string") {
    const record = files.states.has(id) ? (context.work.get(id) ?? storedRecord(files, id)) : undefined;
    if (record === undefined) throw new ToolError("not_found", "Brak zadania " + id + ".", "Wykaz: action=list.");
    return record;
  }
  const latest = visibleWorks(context, files).filter((record) => !isControl(record)).at(-1);
  if (latest === undefined) throw new ToolError("not_found", "Brak zadań w tle w tej sesji.");
  return latest;
}

export { CONTROL_TOOLS, WORK_ID, workNumber, scanWorkFiles, scanOneWork, workFiles, fileSize, lastOutputAt, stateCode, ageMs, shortDuration, visibleWorks, isControl, selectWork };
export type { StreamName, StateCode, OutputFile, WorkFiles };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
