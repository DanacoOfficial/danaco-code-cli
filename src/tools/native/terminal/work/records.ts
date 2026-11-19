// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ToolError, WORK_DIRECTORY, isFinished } from "../../core/index.ts";
import type { ToolContext, WorkRecord } from "../../core/index.ts";

type StreamName = "stdout" | "stderr";
type StateCode = "RUN" | "QUEUE" | "DONE" | "FAIL" | "STOP" | "LOST" | "STALL";

interface OutputFile {
  path: string;
  stream: StreamName;
  sequence: number;
}

/** Pliki katalogu zadań z jednego odczytu katalogu: istniejące stany i pliki wyjścia według zadania. */
interface WorkFiles {
  directory: string;
  states: Set<string>;
  outputs: Map<string, OutputFile[]>;
}

const CONTROL_TOOLS: ReadonlySet<string> = new Set(["Work", "Monitor"]);
const WORK_ID = "^work-[0-9]+$";
const STATE_FILE = /^(work-\d+)\.json$/;
const OUTPUT_FILE = /^(work-\d+)\.(\d+)\.(stdout|stderr)$/;
const CODES: Record<WorkRecord["state"], StateCode> = { queued: "QUEUE", running: "RUN", done: "DONE", error: "FAIL", stopped: "STOP", lost: "LOST" };

function workNumber(id: string): number {
  return Number.parseInt(id.replace(/^work-/, ""), 10);
}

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

/** Pliki katalogu zadań; ze wskazanym zadaniem tylko jego pliki. */
function workFiles(context: ToolContext, id?: unknown): WorkFiles {
  const directory = context.session.path(WORK_DIRECTORY);
  return typeof id === "string" ? scanOneWork(directory, id) : scanWorkFiles(directory);
}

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

function stateCode(record: WorkRecord, outputs: readonly OutputFile[], now: number, stallS: number): StateCode {
  if (record.state !== "running") return CODES[record.state];
  const written = lastOutputAt(outputs);
  return written !== null && now - written > stallS * 1000 ? "STALL" : "RUN";
}

/** Wiek zadania: czas pracy zakończonego albo działającego, czas oczekiwania zadania w kolejce. */
function ageMs(record: WorkRecord, now: number): number {
  const start = record.startedAt ?? record.acceptedAt;
  return Math.max(0, (isFinished(record) ? (record.endedAt ?? now) : now) - start);
}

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

function isControl(record: WorkRecord): boolean {
  return CONTROL_TOOLS.has(record.tool);
}

/** Zadanie wskazane albo ostatnie zadanie niebędące wywołaniem narzędzia sterującego. */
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
