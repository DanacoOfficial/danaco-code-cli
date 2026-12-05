// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/checkpoint/store.ts
// Responsibility:   moduł zapisuje stan początkowy korzeni przestrzeni roboczej oraz punkty będące różnicami względem tego stanu, odczytuje je i wyznacza zmienione ścieżki.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa, z modułów scan i settings programu punktów kontrolnych oraz z modułów node:crypto, node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import { sha256 } from "../../safety/index.ts";
import { sameEntry, scanRoots } from "./scan.ts";
import type { BlobSink, Entry, Scan, ScanOptions, Skipped, StatRow } from "./scan.ts";
import { AREA, DIRECTORY, ENV_PREFIX, readSettings } from "./settings.ts";
import type { CheckpointHost, CheckpointSettings } from "./settings.ts";

/** Stan początkowy jednego korzenia; punkty zapisują wyłącznie różnice względem niego. */
interface Baseline {
  root: string;
  at: number;
  files: Record<string, Entry>;
  /** Puste katalogi korzenia; brak w stanie początkowym starszego zapisu. */
  empty?: string[];
}

/** Stan korzeni poza punktem: wpisy wykluczone, nieczytelne i ponad limit oraz bieżące puste katalogi. */
interface Outside {
  excluded: string[];
  protected: number;
  large: number;
  empty: string[];
}

/** Typ dotyczy: rodzaj punktu kontrolnego: początkowy, automatyczny, ręczny, bezpieczeństwa albo próby. */
type PointKind = "base" | "auto" | "manual" | "safety" | "attempt";

/** Typ dotyczy: liczniki zmian punktu: pliki zmienione, utworzone, usunięte i pozostałe. */
interface Counts {
  modified: number;
  created: number;
  deleted: number;
}

/** Punkt kontrolny sesji: stan plików zmienionych w sesji (`null` oznacza plik usunięty). */
interface Point {
  id: string;
  number: number;
  kind: PointKind;
  turn: number;
  at: number;
  label: string;
  pinned: boolean;
  roots: string[];
  changes: Record<string, Entry | null>;
  counts: Counts;
  /** Pole dotyczy: rozmiar treści plików zmienionych w sesji. */
  bytes: number;
  /** Pole dotyczy: bajty dopisane do magazynu przy tworzeniu punktu. */
  added: number;
  /** Pole dotyczy: liczba plików zmienionych od poprzedniego punktu. */
  delta: number;
  /** Pole dotyczy: pliki zmienione od poprzedniego punktu poza narzędziami sesji. */
  external: string[];
  skipped: Skipped;
  /** Puste katalogi korzeni w chwili punktu; brak w punktach starszego zapisu (katalogi nie są wtedy odtwarzane). */
  empty?: string[];
}

/** Typ dotyczy: metadane zapisu punktu: rodzaj i etykieta. */
interface CaptureMeta {
  kind: Exclude<PointKind, "base">;
  label: string;
  turn: number;
  pinned?: boolean;
  roots: readonly string[];
  /** Wskazuje pliki zmienione poza narzędziami sesji wśród zmienionych od chwili `since`. */
  external?: (paths: readonly string[], since: number) => string[];
  /** Pole dotyczy: punkty wyłączone z usuwania ponad limit przy tym zapisie. */
  protect?: readonly string[];
}

/** Typ dotyczy: wynik zapisu punktu: zapisany punkt oraz identyfikatory punktów usuniętych. */
interface CaptureOutcome {
  point: Point;
  pruned: string[];
  baselines: string[];
  usage: number;
}

/** Identyfikator stanu początkowego korzeni, względem którego zapisywane są punkty. */
const BASE_ID = "cp-0";
const POINT_PATTERN = /^cp-(\d+)$/;
const AUTOMATIC: readonly PointKind[] = ["auto", "safety"];

function sameChange(left: Entry | null | undefined, right: Entry | null | undefined): boolean {
  if (left === undefined || right === undefined || left === null || right === null) return left === right;
  return sameEntry(left, right);
}

/** Ścieżki, których zapis w dwóch zestawach zmian jest różny. */
function changedPaths(before: Record<string, Entry | null>, after: Record<string, Entry | null>): string[] {
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths].filter((path) => !sameChange(before[path], after[path])).sort();
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Klasa dotyczy: magazyn punktów kontrolnych w katalogu sesji: treść plików adresowana skrótem, punkty jako różnice. */
class CheckpointStore {
  readonly directory: string;
  readonly settings: CheckpointSettings;
  readonly #host: CheckpointHost;
  #cache: Map<string, StatRow> | null = null;
  #added = 0;

  constructor(host: CheckpointHost, settings: CheckpointSettings = readSettings(host)) {
    this.#host = host;
    this.settings = settings;
    host.session.area(AREA);
    this.directory = host.session.path(AREA, DIRECTORY);
    for (const name of ["blobs", "points", "roots"]) mkdirSync(join(this.directory, name), { recursive: true, mode: 0o700 });
  }

  #blobPath(hash: string): string {
    return join(this.directory, "blobs", hash.slice(0, 2), hash);
  }

  #sink(): BlobSink {
    return {
      has: (hash) => existsSync(this.#blobPath(hash)),
      put: (hash, data) => {
        const path = this.#blobPath(hash);
        if (existsSync(path)) return;
        mkdirSync(join(this.directory, "blobs", hash.slice(0, 2)), { recursive: true, mode: 0o700 });
        const temporary = path + "." + String(process.pid) + ".tmp";
        writeFileSync(temporary, data, { mode: 0o600 });
        renameSync(temporary, path);
        this.#added += data.length;
      },
    };
  }

  /** Metoda dotyczy: treść pliku z magazynu po kontroli skrótu. */
  blob(hash: string): Uint8Array {
    const path = this.#blobPath(hash);
    const data = existsSync(path) ? readFileSync(path) : null;
    if (data === null || sha256(data) !== hash) throw new ToolError("content_missing", "Treść pliku o skrócie " + hash.slice(0, 12) + " jest niedostępna albo uszkodzona w magazynie punktów.");
    return data;
  }

  #statCache(): Map<string, StatRow> {
    this.#cache ??= new Map(Object.entries(readJson<Record<string, StatRow>>(join(this.directory, "index.json")) ?? {}));
    return this.#cache;
  }

  #saveCache(present: ReadonlyMap<string, Entry>): void {
    const rows = [...this.#statCache()].filter(([path]) => present.has(path));
    this.#cache = new Map(rows);
    this.#host.session.write(AREA + "/" + DIRECTORY + "/index.json", JSON.stringify(Object.fromEntries(rows)));
  }

  #scan(roots: readonly string[], keep: boolean): Scan {
    const options: ScanOptions = {
      exclude: new Set(this.settings.exclude),
      avoid: [this.#host.session.dir],
      fileMaxBytes: this.settings.fileMaxBytes,
      maxFiles: this.settings.maxFiles,
      cache: this.#statCache(),
    };
    if (keep) options.sink = this.#sink();
    const scan = scanRoots(roots, options);
    if (scan.skipped.overflow) throw new ToolError("too_many_files", "Korzenie przestrzeni roboczej mają ponad " + String(this.settings.maxFiles) + " plików; punkt nie powstał.", "Operator podnosi limit zmienną " + ENV_PREFIX + "MAX_FILES albo dodaje wykluczenia w " + ENV_PREFIX + "EXCLUDE.");
    return scan;
  }

  /** Bieżący stan plików korzeni, bez zapisu treści w magazynie. */
  current(roots: readonly string[]): Map<string, Entry> {
    return this.#scan(roots, false).files;
  }

  /** Bieżący stan korzeni poza punktem i bieżące puste katalogi. */
  outside(roots: readonly string[]): Outside {
    const scan = this.#scan(roots, false);
    return { excluded: scan.excluded, protected: scan.skipped.protected, large: scan.skipped.large, empty: scan.empty };
  }

  #baselinePath(root: string): string {
    return join(this.directory, "roots", createHash("sha256").update(root).digest("hex").slice(0, 16) + ".json");
  }

  baselines(): Baseline[] {
    const directory = join(this.directory, "roots");
    return readdirSync(directory)
      .sort()
      .flatMap((name) => readJson<Baseline>(join(directory, name)) ?? []);
  }

  /** Zapisuje stan początkowy korzeni, które go jeszcze nie mają; zwraca te korzenie. */
  ensureBaselines(roots: readonly string[]): string[] {
    const missing = roots.filter((root) => !existsSync(this.#baselinePath(root)));
    for (const root of missing) {
      const scan = this.#scan([root], true);
      const baseline: Baseline = { root, at: this.#host.clock.now(), files: Object.fromEntries(scan.files), empty: scan.empty };
      writeFileSync(this.#baselinePath(root), JSON.stringify(baseline), { mode: 0o600 });
    }
    return missing;
  }

  /** Punkt umowny `cp-0`: stan początkowy wszystkich korzeni. */
  base(): Point {
    const baselines = this.baselines();
    if (baselines.length === 0) throw new ToolError("not_found", "Brak stanu początkowego sesji.", "Stan początkowy zapisuje pierwsze polecenie create.");
    const at = Math.min(...baselines.map((baseline) => baseline.at));
    const skipped = { protected: 0, large: 0, overflow: false };
    return { id: BASE_ID, number: 0, kind: "base", turn: 0, at, label: "stan początkowy", pinned: true, roots: baselines.map((baseline) => baseline.root), changes: {}, counts: { modified: 0, created: 0, deleted: 0 }, bytes: 0, added: 0, delta: 0, external: [], skipped, ...(baselines.every((baseline) => baseline.empty !== undefined) ? { empty: baselines.flatMap((baseline) => baseline.empty ?? []) } : {}) };
  }

  #pointPath(id: string): string {
    return join(this.directory, "points", id + ".json");
  }

  /** Metoda dotyczy: punkty od najstarszego. */
  points(): Point[] {
    return readdirSync(join(this.directory, "points"))
      .filter((name) => /^cp-\d+\.json$/.test(name))
      .flatMap((name) => readJson<Point>(join(this.directory, "points", name)) ?? [])
      .sort((left, right) => left.number - right.number);
  }

  latest(): Point | null {
    return this.points().at(-1) ?? null;
  }

  get(id: string): Point {
    if (id === BASE_ID) return this.base();
    const point = POINT_PATTERN.test(id) ? readJson<Point>(this.#pointPath(id)) : null;
    if (point === null) throw new ToolError("not_found", "Brak punktu kontrolnego " + id + ".", "Wykaz punktów zwraca polecenie list.");
    return point;
  }

  /** Pełny stan plików w punkcie: stan początkowy korzeni punktu z naniesionymi zmianami. */
  state(point: Point): Map<string, Entry> {
    const files = new Map<string, Entry>();
    for (const baseline of this.baselines()) {
      if (point.roots.includes(baseline.root)) for (const [path, entry] of Object.entries(baseline.files)) files.set(path, entry);
    }
    for (const [path, entry] of Object.entries(point.changes)) {
      if (entry === null) files.delete(path);
      else files.set(path, entry);
    }
    return files;
  }

  #changes(roots: readonly string[], files: ReadonlyMap<string, Entry>): { changes: Record<string, Entry | null>; counts: Counts; bytes: number } {
    const changes: Record<string, Entry | null> = {};
    const counts: Counts = { modified: 0, created: 0, deleted: 0 };
    const initial = new Map(this.baselines().filter((baseline) => roots.includes(baseline.root)).flatMap((baseline) => Object.entries(baseline.files)));
    for (const [path, entry] of initial) {
      const present = files.get(path);
      if (present !== undefined && sameEntry(entry, present)) continue;
      changes[path] = present ?? null;
      counts[present === undefined ? "deleted" : "modified"] += 1;
    }
    for (const [path, entry] of files) {
      if (initial.has(path)) continue;
      changes[path] = entry;
      counts.created += 1;
    }
    const bytes = Object.values(changes).reduce((sum, entry) => sum + (entry?.size ?? 0), 0);
    return { changes, counts, bytes };
  }

  #write(draft: Omit<Point, "id" | "number">): Point {
    let number = this.points().reduce((highest, point) => Math.max(highest, point.number), 0);
    for (;;) {
      number += 1;
      const point: Point = { id: "cp-" + String(number), number, ...draft };
      try {
        writeFileSync(this.#pointPath(point.id), JSON.stringify(point), { mode: 0o600, flag: "wx" });
        return point;
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
      }
    }
  }

  /** Tworzy punkt ze stanu korzeni; korzeń bez stanu początkowego dostaje go przed porównaniem. */
  capture(meta: CaptureMeta): CaptureOutcome {
    const baselines = this.ensureBaselines(meta.roots);
    this.#added = 0;
    const scan = this.#scan(meta.roots, true);
    const { changes, counts, bytes } = this.#changes(meta.roots, scan.files);
    const previous = this.latest();
    const delta = changedPaths(previous?.changes ?? {}, changes);
    const external = meta.external?.(delta, previous?.at ?? this.base().at) ?? [];
    const kind = meta.kind;
    const point = this.#write({ kind, turn: meta.turn, at: this.#host.clock.now(), label: meta.label, pinned: meta.pinned === true, roots: [...meta.roots], changes, counts, bytes, added: this.#added, delta: delta.length, external, skipped: scan.skipped, empty: scan.empty });
    this.#saveCache(scan.files);
    const { pruned, usage } = this.prune([point.id, ...(meta.protect ?? [])]);
    return { point, pruned, baselines, usage };
  }

  save(point: Point): void {
    this.#host.session.write(AREA + "/" + DIRECTORY + "/points/" + point.id + ".json", JSON.stringify(point));
  }

  /** Usuwa punkty i treść, do której nie odwołuje się już żaden punkt; zwraca rozmiar magazynu. */
  remove(ids: readonly string[]): number {
    for (const id of ids) rmSync(this.#pointPath(id), { force: true });
    return this.#collect();
  }

  /** Usuwa najstarsze punkty automatyczne ponad limit liczby i rozmiaru; ręczne i przypięte zostają. */
  prune(keep: readonly string[]): { pruned: string[]; usage: number } {
    const pruned: string[] = [];
    let points = this.points();
    let usage = this.usage();
    while (points.length > this.settings.maxPoints || usage > this.settings.maxBytes) {
      const victim = points.find((point) => AUTOMATIC.includes(point.kind) && !point.pinned && !keep.includes(point.id));
      if (victim === undefined) break;
      rmSync(this.#pointPath(victim.id), { force: true });
      points = points.filter((point) => point !== victim);
      pruned.push(victim.id);
      if (usage > this.settings.maxBytes) usage = this.#collect();
    }
    return { pruned, usage: pruned.length > 0 ? this.#collect() : usage };
  }

  #blobs(): { hash: string; path: string; size: number }[] {
    const root = join(this.directory, "blobs");
    return readdirSync(root).flatMap((bucket) =>
      readdirSync(join(root, bucket))
        .filter((name) => !name.endsWith(".tmp"))
        .map((hash) => ({ hash, path: join(root, bucket, hash), size: statSync(join(root, bucket, hash)).size })),
    );
  }

  /** Metoda dotyczy: rozmiar treści w magazynie w bajtach. */
  usage(): number {
    return this.#blobs().reduce((sum, blob) => sum + blob.size, 0);
  }

  #collect(): number {
    const used = new Set<string>();
    for (const baseline of this.baselines()) for (const entry of Object.values(baseline.files)) used.add(entry.hash);
    for (const point of this.points()) for (const entry of Object.values(point.changes)) if (entry !== null) used.add(entry.hash);
    let usage = 0;
    for (const blob of this.#blobs()) {
      if (used.has(blob.hash)) usage += blob.size;
      else rmSync(blob.path, { force: true });
    }
    return usage;
  }
}

export { BASE_ID, CheckpointStore, changedPaths };
export type { Baseline, Outside, PointKind, Counts, Point, CaptureMeta, CaptureOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
