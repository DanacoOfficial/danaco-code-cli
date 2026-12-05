// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/checkpoint/restore.ts
// Responsibility:   moduł planuje przywrócenie plików i katalogów do stanu wskazanego punktu, wykonuje plan krok po kroku oraz wykrywa pliki, których nie można odtworzyć, i pliki zmienione poza narzędziami sesji.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa, z modułów scan i store programu punktów kontrolnych oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { chmodSync, mkdirSync, readdirSync, rmdirSync, symlinkSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import type { ToolContext } from "../../core/index.ts";
import { openSafety, stateMatches } from "../../safety/index.ts";
import type { ChangeStore, FileChange } from "../../safety/index.ts";
import { entryStat, rootOf, sameEntry } from "./scan.ts";
import type { Entry } from "./scan.ts";
import type { CheckpointStore, Point } from "./store.ts";

/** To rodzaj kroku przywracania: zmiana treści, utworzenie, usunięcie albo zmiana praw. */
type StepKind = "modify" | "create" | "delete" | "mode";

/** Jedna zmiana pliku prowadząca od stanu bieżącego do stanu docelowego. */
interface Step {
  path: string;
  kind: StepKind;
  /** To stan docelowy; `null` przy usunięciu. */
  entry: Entry | null;
  /** To stan bieżący; `null` przy utworzeniu. */
  from: Entry | null;
}

/** Plik, którego nie można odtworzyć, wraz z przyczyną. */
interface Blocked {
  path: string;
  reason: string;
}

/** To plan przywrócenia: kroki do wykonania oraz pliki nieodtwarzalne. */
interface RestorePlan {
  steps: Step[];
  blocked: Blocked[];
}

/** To wynik wykonania przywrócenia: identyfikatory operacji oraz liczby kroków według rodzaju. */
interface RestoreOutcome {
  operations: string[];
  counts: Record<StepKind, number>;
}

const UNSTORED = "treść poza magazynem (plik ponad limit rozmiaru)";

/** Zamienia ścieżki filtra na bezwzględne. */
function absolutePaths(paths: readonly string[], cwd: string): string[] {
  return paths.map((path) => (isAbsolute(path) ? resolve(path) : resolve(cwd, path)));
}

function selected(path: string, filter: readonly string[]): boolean {
  return filter.length === 0 || filter.some((item) => path === item || path.startsWith(item + sep));
}

function stepOf(path: string, target: Entry | undefined, present: Entry | undefined): Step | Blocked | null {
  if (sameEntry(target, present)) return null;
  if (target === undefined) return { path, kind: "delete", entry: null, from: present ?? null };
  if (!target.stored) return { path, reason: UNSTORED };
  if (present === undefined) return { path, kind: "create", entry: target, from: null };
  const kind: StepKind = target.kind === present.kind && target.hash === present.hash ? "mode" : "modify";
  return { path, kind, entry: target, from: present };
}

/** Wyznacza zmiany od stanu `current` do stanu `target`; filtr zawęża do plików i katalogów. */
function planRestore(target: ReadonlyMap<string, Entry>, current: ReadonlyMap<string, Entry>, filter: readonly string[] = []): RestorePlan {
  const plan: RestorePlan = { steps: [], blocked: [] };
  const paths = [...new Set([...target.keys(), ...current.keys()])].filter((path) => selected(path, filter)).sort();
  for (const path of paths) {
    const step = stepOf(path, target.get(path), current.get(path));
    if (step === null) continue;
    if ("reason" in step) plan.blocked.push(step);
    else plan.steps.push(step);
  }
  return plan;
}

/**
 * Zlicza kroki przywracania według rodzaju.
 *
 * @param steps Kroki przywracania.
 * @returns Liczby kroków według rodzaju.
 */
function countSteps(steps: readonly Step[]): Record<StepKind, number> {
  const counts: Record<StepKind, number> = { modify: 0, create: 0, delete: 0, mode: 0 };
  for (const step of steps) counts[step.kind] += 1;
  return counts;
}

/** To ostatnia zmiana każdej ścieżki wykonana narzędziami sesji od chwili `since`. */
function sessionChanges(changes: ChangeStore, since: number): Map<string, FileChange> {
  const latest = new Map<string, FileChange>();
  for (const record of changes.list()) {
    if (record.at < since || record.state !== "committed") continue;
    for (const file of record.files) if (!latest.has(file.path)) latest.set(file.path, file);
  }
  return latest;
}

function underRemovedDirectory(path: string, latest: ReadonlyMap<string, FileChange>): boolean {
  for (const change of latest.values()) {
    if (change.directory && change.action === "delete" && path.startsWith(change.path + sep)) return entryStat(path) === null;
  }
  return false;
}

/** Pliki, których bieżący stan nie pochodzi z operacji narzędzi sesji wykonanych od chwili `since`. */
function externalPaths(changes: ChangeStore, paths: readonly string[], since: number): string[] {
  const latest = sessionChanges(changes, since);
  return paths.filter((path) => {
    const change = latest.get(path);
    return change === undefined ? !underRemovedDirectory(path, latest) : !stateMatches(change);
  });
}

/** Czy przed zapisem trzeba usunąć wpis bieżący: zmiana rodzaju wpisu albo celu dowiązania. */
function replaced(step: Step): boolean {
  return step.from !== null && step.entry !== null && (step.entry.kind === "link" || step.from.kind === "link");
}

function removeEmptyParents(path: string, roots: readonly string[]): void {
  const root = rootOf(path, roots);
  let directory = dirname(path);
  while (root !== null && directory !== root && directory.startsWith(root + sep)) {
    try {
      if (readdirSync(directory).length > 0) return;
      rmdirSync(directory);
    } catch {
      return;
    }
    directory = dirname(directory);
  }
}

function finishStep(step: Step): void {
  const entry = step.entry;
  if (entry === null) return;
  if (entry.kind === "file") chmodSync(step.path, entry.mode);
  else if (step.kind !== "mode") {
    mkdirSync(dirname(step.path), { recursive: true });
    symlinkSync(entry.target ?? "", step.path);
  }
}

/**
 * Wykonuje zmiany na warstwie bezpieczeństwa: usunięcia do kosza sesji, zapisy z migawkami. Błąd zapisu
 * wycofuje usunięcia. Dowiązania i prawa plików istniejących są ustawiane po zapisie.
 */
function applyRestore(context: ToolContext, store: CheckpointStore, steps: readonly Step[], roots: readonly string[], summary: string): RestoreOutcome {
  for (const step of steps) context.guard.check(step.kind === "delete" ? "delete" : "write", step.path);
  const changes = openSafety(context).changes;
  const clearing = changes.begin({ summary, tool: context.call.tool });
  for (const step of steps) if (step.kind === "delete" || replaced(step)) clearing.remove(step.path);
  const cleared = clearing.commit();
  for (const step of steps) if (step.kind === "delete") removeEmptyParents(step.path, roots);
  const writing = changes.begin({ summary, tool: context.call.tool });
  let written;
  try {
    for (const step of steps) if (step.entry?.kind === "file" && step.kind !== "mode") writing.write(step.path, store.blob(step.entry.hash), step.entry.mode);
    written = writing.commit();
    for (const step of steps) finishStep(step);
  } catch (failure) {
    if (cleared !== null) clearing.rollback("zapis plików przywracanych nie powiódł się");
    throw failure;
  }
  return { operations: [cleared, written].flatMap((record) => (record === null ? [] : [record.id])), counts: countSteps(steps) };
}

/** To zmiany pustych katalogów prowadzące do stanu punktu: brakujące katalogi punktu i puste katalogi powstałe po punkcie. */
interface DirectoryPlan {
  create: string[];
  remove: string[];
}

const NO_DIRECTORIES: DirectoryPlan = { create: [], remove: [] };

/** Czy katalog istniał w punkcie: był pusty albo zawierał plik lub pusty katalog punktu. */
function knownDirectory(directory: string, point: Point, target: ReadonlyMap<string, Entry>): boolean {
  const inside = (path: string): boolean => path === directory || path.startsWith(directory + sep);
  return (point.empty ?? []).some(inside) || [...target.keys()].some(inside);
}

/** Punkt starszego zapisu i przywrócenie zawężone filtrem nie zmieniają katalogów. */
function planDirectories(store: CheckpointStore, point: Point, filter: readonly string[], emptyNow: readonly string[]): DirectoryPlan {
  if (point.empty === undefined || filter.length > 0) return NO_DIRECTORIES;
  const target = store.state(point);
  const create = point.empty.filter((directory) => entryStat(directory)?.isDirectory() !== true);
  return { create, remove: emptyNow.filter((directory) => !knownDirectory(directory, point, target)) };
}

/** Usuwa pusty katalog powstały po punkcie i jego puste katalogi nadrzędne, których punkt nie zna. */
function removeUnknown(directory: string, point: Point, target: ReadonlyMap<string, Entry>): void {
  const root = rootOf(directory, point.roots);
  let current = directory;
  while (root !== null && current !== root && current.startsWith(root + sep) && !knownDirectory(current, point, target)) {
    try {
      if (readdirSync(current).length > 0) return;
      rmdirSync(current);
    } catch {
      return;
    }
    current = dirname(current);
  }
}

/** Odtwarza puste katalogi punktu po przywróceniu plików: tworzy brakujące i usuwa powstałe po punkcie. */
function applyDirectories(context: ToolContext, store: CheckpointStore, point: Point, plan: DirectoryPlan): void {
  if (point.empty === undefined) return;
  const target = store.state(point);
  for (const directory of plan.remove) {
    context.guard.check("delete", directory);
    removeUnknown(directory, point, target);
  }
  for (const directory of point.empty) {
    if (entryStat(directory)?.isDirectory() === true) continue;
    context.guard.check("write", directory);
    mkdirSync(directory, { recursive: true });
  }
}

/** Kroki przywrócenia punktu względem stanu bieżącego jego korzeni. */
function restoreSteps(store: CheckpointStore, point: Point, filter: readonly string[]): RestorePlan {
  return planRestore(store.state(point), store.current(point.roots), filter);
}

export { absolutePaths, planRestore, restoreSteps, countSteps, externalPaths, applyRestore, planDirectories, applyDirectories };
export type { Step, StepKind, Blocked, RestorePlan, RestoreOutcome, DirectoryPlan };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
