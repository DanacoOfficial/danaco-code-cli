// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { decodeText, diffStat, unifiedDiff } from "../../safety/index.ts";
import { countSteps, planRestore } from "./restore.ts";
import type { Step, StepKind } from "./restore.ts";
import type { Entry } from "./scan.ts";
import type { CheckpointStore, Point } from "./store.ts";

/** Strona porównania: stan plików i dostęp do ich treści. */
interface Side {
  name: string;
  files: ReadonlyMap<string, Entry>;
  read(path: string, entry: Entry): Uint8Array | null;
}

interface FileDiff {
  path: string;
  kind: StepKind;
  /** Wiersze dodane i usunięte; `null` dla treści binarnej, zbyt dużej albo niedostępnej. */
  added: number | null;
  removed: number | null;
}

interface Comparison {
  from: string;
  to: string;
  counts: Record<StepKind, number>;
  files: FileDiff[];
  patch: string;
}

const TEXT_MAX_BYTES = 1_000_000;
const STAT_FILES_MAX = 200;
const LETTERS: Record<StepKind, string> = { modify: "M", create: "A", delete: "D", mode: "P" };

function pointSide(store: CheckpointStore, point: Point): Side {
  return {
    name: point.id,
    files: store.state(point),
    read: (_path, entry) => {
      try {
        return entry.kind === "file" && entry.stored ? store.blob(entry.hash) : null;
      } catch {
        return null;
      }
    },
  };
}

function currentSide(store: CheckpointStore, roots: readonly string[]): Side {
  return {
    name: "stan bieżący",
    files: store.current(roots),
    read: (path, entry) => {
      try {
        return entry.kind === "file" && entry.stored ? readFileSync(path) : null;
      } catch {
        return null;
      }
    },
  };
}

function textOf(side: Side, path: string, entry: Entry | null): string | null {
  if (entry === null) return "";
  if (entry.size > TEXT_MAX_BYTES) return null;
  const data = side.read(path, entry);
  return data === null ? null : decodeText(data);
}

function fileDiff(step: Step, from: Side, to: Side, patches: string[] | null): FileDiff {
  const before = step.kind === "mode" ? null : textOf(from, step.path, step.from);
  const after = before === null ? null : textOf(to, step.path, step.entry);
  if (before === null || after === null) return { path: step.path, kind: step.kind, added: null, removed: null };
  patches?.push(unifiedDiff(before, after, step.path));
  return { path: step.path, kind: step.kind, ...diffStat(before, after) };
}

/** Porównuje dwa stany: zestawienie, wykaz plików z liczbą wierszy i opcjonalnie różnice treści. */
function compareSides(from: Side, to: Side, filter: readonly string[], patch: boolean): Comparison {
  const steps = planRestore(to.files, from.files, filter).steps;
  const patches: string[] | null = patch ? [] : null;
  const files = steps.map((step, index) => (index < STAT_FILES_MAX ? fileDiff(step, from, to, patches) : { path: step.path, kind: step.kind, added: null, removed: null }));
  return { from: from.name, to: to.name, counts: countSteps(steps), files, patch: (patches ?? []).join("") };
}

function countsText(counts: Record<StepKind, number>): string {
  return "zmienione " + String(counts.modify) + ", utworzone " + String(counts.create) + ", usunięte " + String(counts.delete) + (counts.mode > 0 ? ", prawa " + String(counts.mode) : "");
}

function fileLine(file: FileDiff): string {
  const stat = file.added === null || file.removed === null ? "" : " +" + String(file.added) + " −" + String(file.removed);
  return LETTERS[file.kind] + stat + " " + file.path;
}

function comparisonText(comparison: Comparison): string {
  const head = comparison.from + " → " + comparison.to + ": " + countsText(comparison.counts);
  return [head, ...comparison.files.map(fileLine), ...(comparison.patch === "" ? [] : [comparison.patch.trimEnd()])].join("\n");
}

export { LETTERS, pointSide, currentSide, compareSides, countsText, comparisonText };
export type { Side, FileDiff, Comparison };
