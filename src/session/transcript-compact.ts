// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kompakcja pliku transkryptu po granicy kompakcji rozmowy: plik od 5 242 880 B traci wpisy sprzed
// ostatniej granicy, a ostatnie metadane typu last-wins wracają za granicę.

import { closeSync, fstatSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";

const COMPACT_MIN_BYTES = 5_242_880;
const LOW_YIELD_RATIO = 0.1;
const FILE_MODE = 0o600;
const TRANSCRIPT_TYPES: ReadonlySet<string> = new Set(["user", "assistant", "system"]);
const CLEARED_TYPES: ReadonlySet<string> = new Set(["file-history-snapshot", "last-prompt"]);
const LAST_WINS_TYPES: ReadonlySet<string> = new Set(["custom-title", "model", "permission-mode"]);

type CompactFailure = "snapshot_mid_line" | "source_changed" | "io";

type CompactOutcome =
  | { kind: "below" }
  | { kind: "skip" }
  | { kind: "compacted"; bytesBefore: number; bytesAfter: number }
  | { kind: "skipped"; bytesBefore: number; reclaimableBytes: number }
  | { kind: "failed"; reason: CompactFailure };

interface Row {
  type?: unknown;
  subtype?: unknown;
  uuid?: unknown;
  parentUuid?: unknown;
}

interface Plan {
  boundary: number;
  keep: Set<number>;
  lastWins: Map<string, number>;
}

function parsed(line: string): Row | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null ? (value as Row) : undefined;
  } catch {
    return undefined;
  }
}

function isBoundary(row: Row | undefined): boolean {
  return row?.type === "system" && row.subtype === "compact_boundary";
}

/** Przed granicą zostają wiersze nieczytelne, wpis `session_start` i typy spoza znanych klas. */
function keptBefore(row: Row | undefined): boolean {
  if (row === undefined) return true;
  const type = String(row.type);
  if (type === "system" && row.subtype === "session_start") return true;
  return !TRANSCRIPT_TYPES.has(type) && !CLEARED_TYPES.has(type) && !LAST_WINS_TYPES.has(type);
}

/** Wpisy rozmowy sprzed granicy będące rodzicami wpisów za granicą zostają na swoim miejscu. */
function keepParents(rows: readonly (Row | undefined)[], plan: Plan): void {
  const positions = new Map<unknown, number>();
  rows.forEach((row, index) => {
    if (row !== undefined && TRANSCRIPT_TYPES.has(String(row.type))) positions.set(row.uuid, index);
  });
  for (const row of rows.slice(plan.boundary)) {
    const parent = row?.parentUuid === undefined || row.parentUuid === null ? undefined : positions.get(row.parentUuid);
    if (parent !== undefined && parent < plan.boundary) plan.keep.add(parent);
  }
}

function planOf(rows: readonly (Row | undefined)[]): Plan | undefined {
  const boundary = rows.findLastIndex(isBoundary);
  if (boundary < 0) return undefined;
  const plan: Plan = { boundary, keep: new Set(), lastWins: new Map() };
  rows.forEach((row, index) => {
    if (index < boundary && keptBefore(row)) plan.keep.add(index);
    if (row !== undefined && LAST_WINS_TYPES.has(String(row.type))) plan.lastWins.set(String(row.type), index);
  });
  keepParents(rows, plan);
  return plan;
}

/** Wiersze po kompakcji w kolejności pliku; metadane last-wins sprzed granicy trafiają tuż za nią. */
function compactedLines(lines: readonly string[], plan: Plan): string[] {
  const moved = [...plan.lastWins.values()].filter((index) => index < plan.boundary).sort((left, right) => left - right);
  const result: string[] = [];
  lines.forEach((line, index) => {
    if (index >= plan.boundary || plan.keep.has(index)) result.push(line);
    if (index === plan.boundary) for (const position of moved) result.push(lines[position] ?? "");
  });
  return result;
}

function byteLength(lines: readonly string[]): number {
  return lines.reduce((total, line) => total + Buffer.byteLength(line, "utf8") + 1, 0);
}

function writeAll(descriptor: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
}

/** Zapis przez plik tymczasowy; plik zmieniony od odczytu zostaje bez zmian. */
function replace(path: string, lines: readonly string[], read: { size: number; mtimeMs: number }): CompactOutcome {
  const temporary = path + ".compact.tmp." + randomBytes(4).toString("hex");
  const descriptor = openSync(temporary, "w", FILE_MODE);
  let renamed = false;
  try {
    writeAll(descriptor, lines.map((line) => line + "\n").join(""));
    fsyncSync(descriptor);
    const written = fstatSync(descriptor).size;
    const now = statSync(path);
    if (now.size !== read.size || now.mtimeMs !== read.mtimeMs) return { kind: "failed", reason: "source_changed" };
    renameSync(temporary, path);
    renamed = true;
    return { kind: "compacted", bytesBefore: read.size, bytesAfter: written };
  } finally {
    closeSync(descriptor);
    if (!renamed) rmSync(temporary, { force: true });
  }
}

function compactRead(path: string, read: { size: number; mtimeMs: number }): CompactOutcome {
  const text = readFileSync(path, "utf8");
  if (!text.endsWith("\n")) return { kind: "failed", reason: "snapshot_mid_line" };
  const lines = text.slice(0, -1).split("\n");
  const plan = planOf(lines.map(parsed));
  if (plan === undefined) return { kind: "skip" };
  const kept = compactedLines(lines, plan);
  const reclaimableBytes = read.size - byteLength(kept);
  if (reclaimableBytes < read.size * LOW_YIELD_RATIO) return { kind: "skipped", bytesBefore: read.size, reclaimableBytes };
  return replace(path, kept, read);
}

/** Kompakcja pliku `path` po zapisie granicy kompakcji rozmowy; plik mniejszy niż próg zostaje bez zmian. */
function compactTranscriptFile(path: string): CompactOutcome {
  try {
    const read = statSync(path);
    if (read.size < COMPACT_MIN_BYTES) return { kind: "below" };
    return compactRead(path, read);
  } catch {
    return { kind: "failed", reason: "io" };
  }
}

export { COMPACT_MIN_BYTES, compactTranscriptFile };
export type { CompactOutcome };
