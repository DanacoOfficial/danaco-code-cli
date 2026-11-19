// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import type { DebugSession } from "./session.ts";
import type { RunRecord } from "./types.ts";

const PROGRAM = "agents";
const DIRECTORY = "debug";
const RUN_PATTERN = /^run-([0-9]+)$/;

/** Przebiegi pracujące w tym procesie; klucz łączy katalog sesji z identyfikatorem przebiegu. */
const LIVE = new Map<string, DebugSession>();

function liveKey(context: ToolContext, id: string): string {
  return context.session.dir + "\0" + id;
}

function baseDirectory(context: ToolContext): string {
  const directory = join(context.session.area(PROGRAM), DIRECTORY);
  mkdirSync(directory, { recursive: true });
  return directory;
}

function runNumbers(context: ToolContext): number[] {
  return readdirSync(baseDirectory(context))
    .map((name) => RUN_PATTERN.exec(name))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]))
    .sort((a, b) => a - b);
}

/** Zakłada katalog nowego przebiegu i zwraca jego identyfikator. */
function allocateRun(context: ToolContext): string {
  const directory = baseDirectory(context);
  for (let number = (runNumbers(context).pop() ?? 0) + 1; ; number += 1) {
    const path = join(directory, "run-" + number);
    if (existsSync(path)) continue;
    mkdirSync(path);
    return "run-" + number;
  }
}

function runDirectory(context: ToolContext, id: string): string {
  return join(baseDirectory(context), id);
}

function writeState(context: ToolContext, id: string, name: string, value: unknown): string {
  return context.session.write([PROGRAM, DIRECTORY, id, name].join("/"), JSON.stringify(value, null, 1) + "\n");
}

function readState<T>(context: ToolContext, id: string, name: string): T | null {
  const path = join(runDirectory(context, id), name);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
}

function saveRecord(context: ToolContext, record: RunRecord): void {
  writeState(context, record.id, "record.json", record);
}

function listRecords(context: ToolContext): RunRecord[] {
  return runNumbers(context)
    .map((number) => readState<RunRecord>(context, "run-" + number, "record.json"))
    .filter((record) => record !== null);
}

/** Wpis wskazanego przebiegu albo najnowszego, gdy identyfikator nie został podany. */
function loadRecord(context: ToolContext, id: unknown): RunRecord {
  const records = listRecords(context);
  const record = typeof id === "string" ? records.find((item) => item.id === id) : records[records.length - 1];
  if (record === undefined) throw new ToolError("not_found", typeof id === "string" ? "Brak przebiegu " + id + "." : "Sesja nie ma żadnego przebiegu.");
  return record;
}

function appendTranscript(context: ToolContext, id: string, entry: unknown): void {
  appendFileSync(join(runDirectory(context, id), "transcript.jsonl"), JSON.stringify(entry) + "\n");
}

export { LIVE, liveKey, allocateRun, runDirectory, writeState, readState, saveRecord, listRecords, loadRecord, appendTranscript };
