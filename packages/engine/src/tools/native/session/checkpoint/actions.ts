// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/checkpoint/actions.ts
// Responsibility:   moduł tworzy punkty kontrolne, przygotowuje podgląd przywrócenia, wykonuje przywrócenie oraz formatuje wiersze, czasy, rozmiary i alarmy opisujące punkty i ich stan.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa oraz z modułów compare, restore, settings i store programu punktów kontrolnych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolContext } from "../../core/index.ts";
import { ALARM_MARK, openSafety } from "../../safety/index.ts";
import { LETTERS, countsText } from "./compare.ts";
import { applyDirectories, applyRestore, countSteps, externalPaths, planDirectories, restoreSteps } from "./restore.ts";
import type { DirectoryPlan, RestoreOutcome, RestorePlan } from "./restore.ts";
import { workspaceRoots } from "./settings.ts";
import { CheckpointStore } from "./store.ts";
import type { CaptureOutcome, Outside, Point, PointKind } from "./store.ts";

/** Typ dotyczy: podgląd przywrócenia: kroki, pliki nieodtwarzalne i pliki zmienione poza narzędziami sesji. */
interface RestorePreview {
  point: Point;
  plan: RestorePlan;
  external: string[];
  /** Pole dotyczy: puste katalogi do utworzenia i do usunięcia. */
  directories: DirectoryPlan;
  /** Stan korzeni, którego punkt nie obejmuje i przywrócenie nie odtwarza. */
  outside: Outside;
}

/** Typ dotyczy: wynik przywrócenia: wynik wykonania, punkt stanu sprzed przywrócenia oraz liczby plików nieodtwarzalnych i zmienionych poza narzędziami. */
interface RestoreResult {
  outcome: RestoreOutcome;
  /** Punkt stanu sprzed przywrócenia; przywrócenie do niego cofa operację. */
  guard: Point;
  /** Pole dotyczy: liczba plików niezgodnych z punktem po wykonaniu. */
  remaining: number;
  blocked: number;
  directories: DirectoryPlan;
  outside: Outside;
}

const OUTSIDE_SHOWN = 5;

/** Wiersz o stanie poza punktem: nazwy wykluczone i wpisy nieczytelne nie są zapisywane ani odtwarzane. */
function outsideText(outside: Outside): string {
  if (outside.excluded.length + outside.protected === 0) return "";
  const rest = outside.excluded.length > OUTSIDE_SHOWN ? ", …" : "";
  const excluded = outside.excluded.length === 0 ? [] : ["wykluczone nazwy " + String(outside.excluded.length) + " (" + outside.excluded.slice(0, OUTSIDE_SHOWN).join(", ") + rest + ")"];
  const guarded = outside.protected === 0 ? [] : ["nieczytelne " + String(outside.protected)];
  return "poza punktem (stan nieodtwarzany): " + [...excluded, ...guarded].join(", ");
}

function directoriesText(plan: DirectoryPlan): string {
  return plan.create.length + plan.remove.length === 0 ? "" : ", puste katalogi: utworzone " + String(plan.create.length) + ", usunięte " + String(plan.remove.length);
}

/** Stała dotyczy: polskie etykiety rodzajów punktów kontrolnych. */
const KIND_LABELS: Record<PointKind, string> = { base: "początkowy", auto: "auto", manual: "ręczny", safety: "bezpieczeństwa", attempt: "próba" };

/**
 * Formatuje liczbę bajtów w postaci czytelnej, z jednostką B, kB albo większą.
 *
 * @param bytes Liczba bajtów.
 * @returns Rozmiar w postaci tekstu.
 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return String(bytes) + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " kB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

/**
 * Zapisuje chwilę w formacie daty i godziny z dokładnością do minut, w czasie UTC.
 *
 * @param at Chwila w milisekundach od początku epoki.
 * @returns Data i godzina w postaci tekstu.
 */
function formatTime(at: number): string {
  return new Date(at).toISOString().slice(0, 16).replace("T", " ");
}

/**
 * Składa wiersz opisu punktu kontrolnego: identyfikator, tura, rodzaj, czas i liczba zmienionych plików.
 *
 * @param point Punkt kontrolny.
 * @returns Wiersz opisu.
 */
function pointLine(point: Point): string {
  const files = Object.keys(point.changes).length;
  const head = point.id + " tura " + String(point.turn) + " " + KIND_LABELS[point.kind] + " " + formatTime(point.at);
  return head + " plików " + String(files) + " " + formatSize(point.bytes) + " „" + point.label + "”" + (point.pinned ? " [przypięty]" : "");
}

/** Funkcja dotyczy: numer tury w toku: następny po ostatnim punkcie automatycznym. */
function currentTurn(store: CheckpointStore): number {
  return store.points().reduce((highest, point) => (point.kind === "auto" ? Math.max(highest, point.turn) : highest), 0) + 1;
}

/** Tworzy punkt ze stanu korzeni przestrzeni roboczej i oznacza zmiany wykonane poza narzędziami sesji. */
function capturePoint(context: ToolContext, store: CheckpointStore, meta: { kind: Exclude<PointKind, "base">; label: string; turn: number; pinned?: boolean; protect?: readonly string[] }): CaptureOutcome {
  const changes = openSafety(context).changes;
  const outcome = store.capture({ ...meta, roots: workspaceRoots(context), external: (paths, since) => externalPaths(changes, paths, since) });
  context.audit({ event: "checkpoint_create", point: outcome.point.id, kind: meta.kind, turn: meta.turn, files: Object.keys(outcome.point.changes).length });
  return outcome;
}

/**
 * Przygotowuje podgląd przywrócenia punktu bez zmiany plików.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param store Magazyn punktów kontrolnych.
 * @param point Punkt, do którego stanu ma nastąpić przywrócenie.
 * @param filter Ścieżki ograniczające zakres przywrócenia; pusta lista oznacza cały zakres.
 * @returns Podgląd przywrócenia.
 */
function previewRestore(context: ToolContext, store: CheckpointStore, point: Point, filter: readonly string[]): RestorePreview {
  const plan = restoreSteps(store, point, filter);
  const external = externalPaths(openSafety(context).changes, plan.steps.map((step) => step.path), point.at);
  const outside = store.outside(point.roots);
  return { point, plan, external, directories: planDirectories(store, point, filter, outside.empty), outside };
}

/**
 * Składa wiersze alarmu o plikach zmienionych po punkcie poza narzędziami sesji, które przywrócenie by nadpisało.
 *
 * @param preview Podgląd przywrócenia.
 * @returns Tablica wierszy alarmu; pusta, gdy takich plików nie ma.
 */
function alarmLine(preview: RestorePreview): string[] {
  if (preview.external.length === 0) return [];
  return [ALARM_MARK + ": plików zmienionych po punkcie poza narzędziami sesji: " + String(preview.external.length) + " — cofnięcie nadpisze te zmiany; wykonanie wymaga confirm_external=true !!!"];
}

/** Wiersze podglądu po wierszu planu: pliki nieodtwarzalne i kroki; znak „!” oznacza plik zmieniony poza sesją. */
function previewLines(preview: RestorePreview): string[] {
  const blocked = preview.plan.blocked.map((item) => "? " + item.path + " — " + item.reason);
  const external = new Set(preview.external);
  const steps = preview.plan.steps.map((step) => (external.has(step.path) ? "! " : "") + LETTERS[step.kind] + " " + step.path);
  const directories = [...preview.directories.create.map((path) => "A " + path + "/ (pusty katalog)"), ...preview.directories.remove.map((path) => "D " + path + "/ (pusty katalog)")];
  const outside = outsideText(preview.outside);
  return [...(outside === "" ? [] : [outside]), ...blocked, ...steps, ...directories];
}

/**
 * Składa podsumowanie podglądu przywrócenia: liczby kroków według rodzaju, katalogów i plików nieodtwarzalnych.
 *
 * @param preview Podgląd przywrócenia.
 * @returns Podsumowanie w postaci tekstu.
 */
function previewSummary(preview: RestorePreview): string {
  const blocked = preview.plan.blocked.length;
  return countsText(countSteps(preview.plan.steps)) + directoriesText(preview.directories) + (blocked > 0 ? ", nieodtwarzalne " + String(blocked) : "");
}

/**
 * Przywraca pliki do stanu punktu. Przed zmianą zapisuje stan bieżący jako punkt `guard`, a po zmianie
 * porównuje stan plików z punktem.
 */
function executeRestore(context: ToolContext, store: CheckpointStore, point: Point, filter: readonly string[], guard: { kind: "safety" | "attempt"; label: string; turn?: number }): RestoreResult {
  const saved = capturePoint(context, store, { kind: guard.kind, label: guard.label, turn: guard.turn ?? currentTurn(store), protect: [point.id] }).point;
  const plan = restoreSteps(store, point, filter);
  const directories = planDirectories(store, point, filter, store.outside(point.roots).empty);
  const outcome = applyRestore(context, store, plan.steps, point.roots, "przywrócenie " + point.id);
  if (filter.length === 0) applyDirectories(context, store, point, directories);
  const outside = store.outside(point.roots);
  const left = planDirectories(store, point, filter, outside.empty);
  const remaining = restoreSteps(store, point, filter).steps.length + left.create.length + left.remove.length;
  context.audit({ event: "checkpoint_restore", point: point.id, guard: saved.id, files: plan.steps.length, remaining });
  return { outcome, guard: saved, remaining, blocked: plan.blocked.length, directories, outside };
}

/**
 * Składa opis wykonanego przywrócenia.
 *
 * @param result Wynik przywrócenia.
 * @returns Opis w postaci tekstu.
 */
function restoredText(result: RestoreResult): string {
  const blocked = result.blocked > 0 ? ", nieodtwarzalne " + String(result.blocked) : "";
  const outside = outsideText(result.outside);
  const match = result.remaining > 0 ? "niezgodne " + String(result.remaining) : outside === "" ? "zgodność pełna" : "zgodność plików objętych punktem pełna";
  return countsText(result.outcome.counts) + directoriesText(result.directories) + blocked + " | " + match + (outside === "" ? "" : " | " + outside);
}

export { KIND_LABELS, formatSize, formatTime, pointLine, currentTurn, capturePoint, previewRestore, alarmLine, previewLines, previewSummary, executeRestore, restoredText };
export type { RestorePreview, RestoreResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
