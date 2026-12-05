// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/safety/store.ts
// Responsibility:   moduł utrwala operacje zmieniające pliki w katalogu sesji, wykonuje zapis atomowy, zachowuje migawki treści sprzed zmiany oraz kosz usuniętych wpisów, prowadzi dziennik operacji wraz z transakcją i obserwacją stanu plików, a także realizuje planowanie i wykonanie cofnięcia zmian.
// Dependencies:     moduł korzysta z operacji systemu plików modułu node:fs, z operacji ścieżki modułu node:path, z typu błędu narzędzia i dostępu do sesji rdzenia oraz z prymitywów modułu text.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { EnvSource, SessionAccess } from "../core/index.ts";
import { decodeText, diffStat, sha256, unifiedDiff } from "./text.ts";

/** Część kontekstu wywołania potrzebna warstwie bezpieczeństwa; `ToolContext` spełnia ten interfejs. */
interface SafetyHost {
  session: SessionAccess;
  clock: { now(): number };
  call?: { id: string; tool: string; command: string | null };
  env?: EnvSource;
  audit?(event: Record<string, unknown>): void;
}

/** To rodzaj zmiany pojedynczego wpisu: utworzenie, modyfikacja albo usunięcie. */
type FileAction = "create" | "modify" | "delete";

/** To zmiana jednego pliku albo katalogu w operacji. */
interface FileChange {
  path: string;
  action: FileAction;
  directory: boolean;
  beforeHash: string | null;
  afterHash: string | null;
  mode: number | null;
  /** To ścieżka migawki treści sprzed zmiany w katalogu sesji. */
  snapshot: string | null;
  /** To ścieżka usuniętego wpisu w koszu sesji. */
  trash: string | null;
  /** Ścieżka w koszu, z której wpis został przywrócony. */
  revived: string | null;
  added: number;
  removed: number;
  /** Identyfikator operacji, która cofnęła tę zmianę. */
  undoneBy: string | null;
}

/** To zapis pojedynczej operacji dziennika: identyfikator, znacznik czasu, narzędzie, stan, lista zmian plików oraz powiązania cofnięć. */
interface OperationRecord {
  id: string;
  at: number;
  tool: string;
  work: string | null;
  summary: string;
  state: "committed" | "rolled_back";
  reason: string | null;
  /** To identyfikatory operacji cofniętych przez tę operację. */
  undoes: string[];
  files: FileChange[];
  diffPath: string | null;
}

/** To dane opisowe operacji dostarczane przez narzędzie: nazwa narzędzia, streszczenie oraz identyfikatory operacji cofanych. */
interface OperationMeta {
  tool?: string;
  summary: string;
  undoes?: readonly string[];
}

/** To kryteria wyboru operacji z dziennika: ograniczenie do ścieżki, górny limit liczby pozycji oraz uwzględnienie usunięć. */
interface ListFilter {
  path?: string;
  limit?: number;
  deleted?: boolean;
}

/** To wskazanie zakresu cofnięcia: ostatnia operacja, operacja o wskazanym identyfikatorze albo zmiany pliku od wskazanego momentu. */
type UndoSelector = { kind: "last" } | { kind: "operation"; id: string } | { kind: "file"; path: string; since?: string | number };

/** To pojedynczy krok planu cofnięcia: ścieżka pliku, rodzaj przywrócenia, źródło treści oraz prawa pliku. */
interface UndoStep {
  path: string;
  restore: "write" | "remove" | "revive" | "none";
  source: string | null;
  mode: number | null;
}

/** Przeszkoda cofnięcia: ścieżka pliku oraz przyczyna, dla której kroku nie można bezpiecznie wykonać. */
interface UndoConflict {
  path: string;
  reason: string;
}

/** To plan cofnięcia: objęte operacje, kroki przywrócenia, wykryte przeszkody, oznaczenia operacji oraz znacznik łańcucha zmian jednego pliku. */
interface UndoPlan {
  operations: string[];
  steps: UndoStep[];
  conflicts: UndoConflict[];
  marks: { operation: string; path: string }[];
  /** Plan obejmuje łańcuch zmian jednego pliku zamiast jednej operacji. */
  chain: boolean;
}

/** Wynik wykonania cofnięcia: zastosowany plan oraz zapis operacji, która dokonała cofnięcia. */
interface UndoOutcome {
  plan: UndoPlan;
  /** Operacja wykonująca cofnięcie; `null`, gdy stan plików już odpowiadał stanowi sprzed zmian. */
  operation: OperationRecord | null;
}

type Staged = { kind: "write"; path: string; data: Uint8Array; mode: number | null } | { kind: "remove"; path: string } | { kind: "revive"; path: string; source: string };

/** Nazwa obszaru magazynu sesji, w którym przechowywane są dane modułu bezpieczeństwa. */
const AREA = "safety";
const OPERATIONS = "operations";
const JOURNAL = "journal.jsonl";
const RECORD_FILE = "operation.json";
const DIFF_FILE = "change.diff";
const DIFF_TEXT_MAX = 1_000_000;
const OBSERVE_MAX_FILES = 2000;
const OBSERVE_MAX_BYTES = 64 * 1024 * 1024;
const NOOP = "bez-zmian";

/**
 * Odczytuje atrybuty wpisu systemu plików bez podążania za dowiązaniami symbolicznymi.
 *
 * @param path Ścieżka wpisu.
 * @returns Atrybuty wpisu albo `null`, gdy wpis nie istnieje lub nie można go odczytać.
 */
function entryStat(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/**
 * Wydobywa numer porządkowy z identyfikatora operacji w postaci `op-<liczba>`.
 *
 * @param id Identyfikator operacji.
 * @returns Numer operacji albo `NaN`, gdy identyfikator nie ma oczekiwanej postaci.
 */
function operationNumber(id: string): number {
  return Number(/^op-(\d+)$/.exec(id)?.[1] ?? Number.NaN);
}

/** Przenosi wpis; między systemami plików kopiuje i usuwa źródło. */
function moveEntry(from: string, to: string, rename: (from: string, to: string) => void = renameSync): void {
  mkdirSync(dirname(to), { recursive: true });
  try {
    rename(from, to);
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code !== "EXDEV") throw failure;
    cpSync(from, to, { recursive: true, preserveTimestamps: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * To zapis atomowy: plik tymczasowy w katalogu docelowym i zmiana nazwy. Plik o kilku dowiązaniach twardych jest
 * zapisywany w miejscu, bo zmiana nazwy zostawiłaby pozostałe nazwy pliku ze starą treścią.
 */
function writeAtomic(path: string, data: Uint8Array, mode: number | null): void {
  mkdirSync(dirname(path), { recursive: true });
  const present = entryStat(path);
  if (present !== null && present.isFile() && present.nlink > 1) {
    writeFileSync(path, data);
    if (mode !== null) chmodSync(path, mode);
    return;
  }
  const temporary = join(dirname(path), "." + basename(path) + ".danaco-" + String(process.pid) + ".tmp");
  try {
    writeFileSync(temporary, data, { mode: mode ?? 0o644 });
    if (mode !== null) chmodSync(temporary, mode);
    renameSync(temporary, path);
  } catch (failure) {
    rmSync(temporary, { force: true });
    throw failure;
  }
}

function textDiff(path: string, before: Uint8Array | null, after: Uint8Array | null): { diff: string; added: number; removed: number } {
  const beforeText = before === null ? "" : before.length > DIFF_TEXT_MAX ? null : decodeText(before);
  const afterText = after === null ? "" : after.length > DIFF_TEXT_MAX ? null : decodeText(after);
  if (beforeText === null || afterText === null) return { diff: "Treść binarna albo zbyt duża: " + path + "\n", added: 0, removed: 0 };
  return { diff: unifiedDiff(beforeText, afterText, path), ...diffStat(beforeText, afterText) };
}

function emptyChange(path: string, action: FileAction): FileChange {
  return { path, action, directory: false, beforeHash: null, afterHash: null, mode: null, snapshot: null, trash: null, revived: null, added: 0, removed: 0, undoneBy: null };
}

/** Przywraca stan pliku sprzed zmiany; używane przy wycofaniu transakcji. */
function revertChange(change: FileChange): void {
  if (change.revived !== null) moveEntry(change.path, change.revived);
  else if (change.action === "create") rmSync(change.path, { force: true });
  else if (change.trash !== null) moveEntry(change.trash, change.path);
  else if (change.snapshot !== null) writeAtomic(change.path, readFileSync(change.snapshot), change.mode);
}

/**
 * Migawka treści sprzed zmiany po kontroli spójności: treść inna niż zapisana w rekordzie operacji (`beforeHash`)
 * odrzuca przywrócenie, zamiast po cichu zapisać w pliku treść zmienioną poza warstwą bezpieczeństwa.
 */
function intactSnapshot(change: FileChange): string | null {
  const source = change.snapshot;
  if (source === null || change.beforeHash === null) return source;
  const stat = entryStat(source);
  if (stat !== null && stat.isFile() && sha256(readFileSync(source)) === change.beforeHash) return source;
  throw new ToolError("snapshot_damaged", "Migawka pliku " + change.path + " jest uszkodzona albo została zmieniona poza warstwą bezpieczeństwa; przywrócenie odrzucone.", "Plik pozostał bez zmian; treść sprzed zmiany odtwórz z repozytorium albo z kopii.");
}

/** Czy bieżący stan pliku odpowiada stanowi pozostawionemu przez zmianę. */
function stateMatches(change: FileChange): boolean {
  const stat = entryStat(change.path);
  if (change.action === "delete") return stat === null || (stat.isSymbolicLink() && !change.directory);
  if (stat === null) return false;
  if (change.directory || stat.isDirectory()) return change.directory && stat.isDirectory();
  return sha256(readFileSync(change.path)) === change.afterHash;
}

/** To transakcja zmian wielu plików: wszystko albo nic, z migawką każdego pliku przed zmianą. */
class Transaction {
  readonly #store: ChangeStore;
  readonly #meta: OperationMeta;
  readonly #staged: Staged[] = [];
  readonly #diffs: string[] = [];
  #record: OperationRecord | null = null;
  #closed = false;

  constructor(store: ChangeStore, meta: OperationMeta) {
    this.#store = store;
    this.#meta = meta;
  }

  /** To ścieżki objęte transakcją w kolejności zgłoszenia. */
  get paths(): string[] {
    return this.#staged.map((entry) => entry.path);
  }

  #stage(entry: Staged): this {
    if (this.#closed) throw new ToolError("transaction_closed", "Transakcja została już zakończona.");
    const present = this.#staged.findIndex((item) => item.path === entry.path);
    if (present === -1) this.#staged.push(entry);
    else this.#staged[present] = entry;
    return this;
  }

  /** Zgłasza zapis pełnej treści pliku; plik nieistniejący zostanie utworzony. */
  write(path: string, content: string | Uint8Array, mode: number | null = null): this {
    const data = typeof content === "string" ? new TextEncoder().encode(content) : content;
    return this.#stage({ kind: "write", path, data, mode });
  }

  /** Zgłasza usunięcie pliku albo katalogu do kosza sesji. */
  remove(path: string): this {
    return this.#stage({ kind: "remove", path });
  }

  /** Zgłasza przywrócenie wpisu z kosza sesji pod wskazaną ścieżkę. */
  revive(path: string, source: string): this {
    return this.#stage({ kind: "revive", path, source });
  }

  /** Wykonuje wszystkie zgłoszone zmiany albo żadnej; `null` oznacza brak różnic względem stanu plików. */
  commit(): OperationRecord | null {
    if (this.#closed) throw new ToolError("transaction_closed", "Transakcja została już zakończona.");
    this.#closed = true;
    const entries = this.#staged.filter((entry) => !this.#isNoop(entry));
    if (entries.length === 0) return null;
    const { id, directory } = this.#store.allocate();
    const applied: FileChange[] = [];
    try {
      entries.forEach((entry, index) => applied.push(this.#apply(entry, index, directory)));
    } catch (failure) {
      for (const change of applied.reverse()) revertChange(change);
      rmSync(directory, { recursive: true, force: true });
      if (failure instanceof ToolError) throw failure;
      throw new ToolError("write_failed", "Zapis nie powiódł się, wszystkie zmiany transakcji wycofano: " + (failure as Error).message + ".");
    }
    this.#record = this.#store.record(id, directory, this.#meta, applied, this.#diffs.join(""));
    return this.#record;
  }

  /** Wycofuje wykonaną transakcję i oznacza operację jako wycofaną z podaną przyczyną. */
  rollback(reason: string): OperationRecord {
    const record = this.#record;
    if (record === null || record.state !== "committed") throw new ToolError("transaction_closed", "Brak wykonanej transakcji do wycofania.");
    for (const change of [...record.files].reverse()) revertChange(change);
    record.state = "rolled_back";
    record.reason = reason;
    this.#store.save(record, "rollback");
    return record;
  }

  #isNoop(entry: Staged): boolean {
    if (entry.kind !== "write") return false;
    const stat = entryStat(entry.path);
    return stat !== null && stat.isFile() && Buffer.from(entry.data).equals(readFileSync(entry.path));
  }

  #apply(entry: Staged, index: number, directory: string): FileChange {
    if (entry.kind === "write") return this.#applyWrite(entry, index, directory);
    if (entry.kind === "remove") return this.#applyRemove(entry.path, index, directory);
    return this.#applyRevive(entry.path, entry.source);
  }

  #applyWrite(entry: Extract<Staged, { kind: "write" }>, index: number, directory: string): FileChange {
    const stat = entryStat(entry.path);
    const path = stat?.isSymbolicLink() === true ? realpathSync(entry.path) : entry.path;
    if (stat?.isDirectory() === true) throw new ToolError("is_directory", "Ścieżka wskazuje katalog: " + path + ".");
    const before = stat === null ? null : readFileSync(path);
    const change = emptyChange(path, before === null ? "create" : "modify");
    if (before !== null) {
      change.snapshot = join(directory, "before-" + String(index));
      writeFileSync(change.snapshot, before, { mode: 0o600 });
      change.beforeHash = sha256(before);
    }
    change.mode = stat === null ? entry.mode : stat.mode & 0o777;
    change.afterHash = sha256(entry.data);
    writeAtomic(path, entry.data, change.mode);
    const difference = textDiff(path, before, entry.data);
    this.#diffs.push(difference.diff);
    return { ...change, added: difference.added, removed: difference.removed };
  }

  #applyRemove(path: string, index: number, directory: string): FileChange {
    const stat = entryStat(path);
    if (stat === null) throw new ToolError("not_found", "Brak pliku do usunięcia: " + path + ".");
    const change = emptyChange(path, "delete");
    change.directory = stat.isDirectory();
    change.mode = stat.mode & 0o777;
    if (stat.isFile()) change.beforeHash = sha256(readFileSync(path));
    change.trash = join(directory, "trash-" + String(index), basename(path));
    moveEntry(path, change.trash);
    this.#diffs.push("Usunięto do kosza sesji: " + path + "\n");
    return change;
  }

  #applyRevive(path: string, source: string): FileChange {
    if (entryStat(path) !== null) throw new ToolError("conflict", "Ścieżka jest zajęta, przywrócenie z kosza niemożliwe: " + path + ".");
    const stat = entryStat(source);
    if (stat === null) throw new ToolError("not_found", "Brak wpisu w koszu sesji: " + source + ".");
    const change = emptyChange(path, "create");
    change.directory = stat.isDirectory();
    change.revived = source;
    if (stat.isFile()) change.afterHash = sha256(readFileSync(source));
    moveEntry(source, path);
    this.#diffs.push("Przywrócono z kosza sesji: " + path + "\n");
    return change;
  }
}

interface Watched {
  path: string;
  hash: string | null;
  snapshot: string | null;
  mode: number | null;
}

/** To obserwacja plików wokół polecenia zewnętrznego: migawka przed, porównanie i wpis do dziennika po. */
class Observation {
  /** To ścieżki pominięte po przekroczeniu limitu liczby plików albo rozmiaru migawek. */
  readonly incomplete: string[] = [];
  readonly #store: ChangeStore;
  readonly #meta: OperationMeta;
  readonly #id: string;
  readonly #directory: string;
  readonly #watched: Watched[] = [];
  #bytes = 0;
  #closed = false;

  constructor(store: ChangeStore, meta: OperationMeta, paths: readonly string[], limits: { files: number; bytes: number }) {
    this.#store = store;
    this.#meta = meta;
    const allocated = store.allocate();
    this.#id = allocated.id;
    this.#directory = allocated.directory;
    for (const path of paths) this.#capture(path, limits);
  }

  /** To liczba plików objętych migawką. */
  get tracked(): number {
    return this.#watched.length;
  }

  #capture(path: string, limits: { files: number; bytes: number }): void {
    const stat = entryStat(path);
    if (stat === null) {
      this.#watched.push({ path, hash: null, snapshot: null, mode: null });
    } else if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) this.#capture(join(path, name), limits);
    } else if (stat.isFile()) {
      if (this.#watched.length >= limits.files || this.#bytes + stat.size > limits.bytes) {
        this.incomplete.push(path);
        return;
      }
      const data = readFileSync(path);
      const snapshot = join(this.#directory, "before-" + String(this.#watched.length));
      writeFileSync(snapshot, data, { mode: 0o600 });
      this.#bytes += data.length;
      this.#watched.push({ path, hash: sha256(data), snapshot, mode: stat.mode & 0o777 });
    }
  }

  #compare(item: Watched, diffs: string[]): FileChange | null {
    const stat = entryStat(item.path);
    const after = stat !== null && stat.isFile() ? readFileSync(item.path) : null;
    const afterHash = after === null ? null : sha256(after);
    if (afterHash === item.hash) return null;
    const action: FileAction = item.hash === null ? "create" : after === null ? "delete" : "modify";
    const before = item.snapshot === null ? null : readFileSync(item.snapshot);
    const difference = textDiff(item.path, before, after);
    diffs.push(difference.diff);
    return { ...emptyChange(item.path, action), beforeHash: item.hash, afterHash, snapshot: item.snapshot, mode: item.mode, added: difference.added, removed: difference.removed };
  }

  /** Porównuje stan plików z migawką i zapisuje operację; `null`, gdy nic się nie zmieniło. */
  finish(): OperationRecord | null {
    if (this.#closed) throw new ToolError("transaction_closed", "Obserwacja została już zakończona.");
    this.#closed = true;
    const diffs: string[] = [];
    const changes = this.#watched.map((item) => this.#compare(item, diffs)).filter((change): change is FileChange => change !== null);
    if (changes.length === 0) {
      rmSync(this.#directory, { recursive: true, force: true });
      return null;
    }
    return this.#store.record(this.#id, this.#directory, this.#meta, changes, diffs.join(""));
  }

  /** Porzuca obserwację i usuwa migawki. */
  discard(): void {
    this.#closed = true;
    rmSync(this.#directory, { recursive: true, force: true });
  }
}

/** To odbiorca powiadomienia o przywróceniu plików przez cofnięcie: ścieżki i identyfikator operacji cofającej. */
type RestoreListener = (paths: readonly string[], operation: string | null) => void;

const restoreListeners = new Set<RestoreListener>();

/** Rejestruje odbiorcę wywoływanego po każdym cofnięciu; zwraca funkcję wyrejestrowującą. */
function onRestored(listener: RestoreListener): () => void {
  restoreListeners.add(listener);
  return () => void restoreListeners.delete(listener);
}

/** To magazyn operacji zmieniających pliki: migawki, dziennik, kosz sesji i cofanie. */
class ChangeStore {
  readonly root: string;
  readonly #host: SafetyHost;
  readonly #operations: string;
  #next = 0;

  constructor(host: SafetyHost) {
    this.#host = host;
    this.root = host.session.area(AREA);
    this.#operations = host.session.path(AREA, OPERATIONS);
    mkdirSync(this.#operations, { recursive: true, mode: 0o700 });
  }

  begin(meta: OperationMeta): Transaction {
    return new Transaction(this, meta);
  }

  /** Rozpoczyna obserwację ścieżek przed poleceniem zewnętrznym (na przykład poleceniem terminala). */
  observe(paths: readonly string[], meta: OperationMeta): Observation {
    const env = this.#host.env ?? {};
    const files = Number(env["DANACO_CODE_CLI_TOOLS_SAFETY_OBSERVE_MAX_FILES"] ?? OBSERVE_MAX_FILES);
    const bytes = Number(env["DANACO_CODE_CLI_TOOLS_SAFETY_OBSERVE_MAX_BYTES"] ?? OBSERVE_MAX_BYTES);
    return new Observation(this, meta, paths, { files, bytes });
  }

  /** Rezerwuje identyfikator i katalog operacji; bezpieczne przy równoległych procesach. */
  allocate(): { id: string; directory: string } {
    if (this.#next === 0) this.#next = this.#ids().reduce((highest, id) => Math.max(highest, operationNumber(id)), 0) + 1;
    for (;;) {
      const id = "op-" + String(this.#next);
      this.#next += 1;
      try {
        mkdirSync(join(this.#operations, id), { mode: 0o700 });
        return { id, directory: join(this.#operations, id) };
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
      }
    }
  }

  /** Zapisuje nową operację z różnicą treści i dopisuje ją do dziennika. */
  record(id: string, directory: string, meta: OperationMeta, files: FileChange[], diff: string): OperationRecord {
    const call = this.#host.call;
    const diffPath = join(directory, DIFF_FILE);
    writeFileSync(diffPath, diff, { mode: 0o600 });
    const record: OperationRecord = { id, at: this.#host.clock.now(), tool: meta.tool ?? call?.tool ?? "", work: call?.id ?? null, summary: meta.summary, state: "committed", reason: null, undoes: [...(meta.undoes ?? [])], files, diffPath };
    this.save(record, "commit");
    return record;
  }

  /** Utrwala stan operacji i dopisuje zdarzenie do dziennika. */
  save(record: OperationRecord, event: "commit" | "rollback" | "undo"): void {
    writeAtomic(join(this.#operations, record.id, RECORD_FILE), new TextEncoder().encode(JSON.stringify(record)), 0o600);
    const entry = { id: record.id, event, at: this.#host.clock.now(), tool: record.tool, work: record.work, files: record.files.map((file) => file.path), reason: record.reason };
    appendFileSync(join(this.root, JOURNAL), JSON.stringify(entry) + "\n", { mode: 0o600 });
    this.#host.audit?.({ event: "safety_" + event, operation: record.id, files: record.files.length });
  }

  #ids(): string[] {
    return readdirSync(this.#operations).filter((name) => /^op-\d+$/.test(name));
  }

  #load(id: string): OperationRecord | null {
    const path = join(this.#operations, id, RECORD_FILE);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as OperationRecord) : null;
  }

  /** Operacja o podanym identyfikatorze; brak jest błędem `not_found`. */
  get(id: string): OperationRecord {
    const record = /^op-\d+$/.test(id) ? this.#load(id) : null;
    if (record === null) throw new ToolError("not_found", "Brak operacji " + id + ".", "Wykaz operacji zwraca polecenie list.");
    return record;
  }

  /** Operacje od najnowszej; filtr zawęża do ścieżki albo do operacji z usunięciami. */
  list(filter: ListFilter = {}): OperationRecord[] {
    const records = this.#ids()
      .sort((a, b) => operationNumber(b) - operationNumber(a))
      .map((id) => this.#load(id))
      .filter((record): record is OperationRecord => record !== null)
      .filter((record) => filter.path === undefined || record.files.some((file) => file.path === filter.path))
      .filter((record) => filter.deleted !== true || record.files.some((file) => file.action === "delete"));
    return filter.limit === undefined ? records : records.slice(0, filter.limit);
  }

  /** To różnica treści zapisana przy operacji. */
  diff(id: string): string {
    const path = this.get(id).diffPath;
    return path !== null && existsSync(path) ? readFileSync(path, "utf8") : "";
  }

  /** Najnowsza operacja możliwa do cofnięcia; operacje cofające i już cofnięte są pomijane. */
  last(): OperationRecord | undefined {
    return this.list().find((record) => record.state === "committed" && record.undoes.length === 0 && record.files.some((file) => file.undoneBy === null));
  }

  #laterChange(path: string, after: OperationRecord): string {
    const later = this.list({ path }).find((record) => operationNumber(record.id) > operationNumber(after.id) && record.state === "committed" && record.files.some((file) => file.path === path && file.undoneBy === null));
    return later === undefined ? "zmieniony poza dziennikiem operacji" : "zmieniony później przez " + later.id + " (" + later.tool + ")";
  }

  #step(change: FileChange): UndoStep {
    const exists = entryStat(change.path) !== null;
    const base = { path: change.path, mode: change.mode };
    if (change.action === "create") return { ...base, restore: exists ? "remove" : "none", source: null };
    if (change.action === "modify") return { ...base, restore: "write", source: intactSnapshot(change) };
    if (change.trash === null) return { ...base, restore: "write", source: intactSnapshot(change) };
    if (!exists) return { ...base, restore: "revive", source: change.trash };
    if (change.directory) throw new ToolError("conflict", "Katalog " + change.path + " istnieje; przywrócenie katalogu z kosza wymaga wolnej ścieżki.", "Usuń bieżący katalog narzędziem Delete (trafi do kosza sesji), a następnie powtórz Undo.");
    return { ...base, restore: "write", source: change.trash };
  }

  #planOperation(record: OperationRecord): UndoPlan {
    if (record.state !== "committed") throw new ToolError("nothing_to_undo", "Operacja " + record.id + " została wycofana samoczynnie: " + (record.reason ?? "") + ".");
    const active = record.files.filter((file) => file.undoneBy === null);
    if (active.length === 0) throw new ToolError("nothing_to_undo", "Operacja " + record.id + " jest już cofnięta.");
    const plan: UndoPlan = { operations: [record.id], steps: [], conflicts: [], marks: [], chain: false };
    for (const change of [...active].reverse()) {
      if (!stateMatches(change)) plan.conflicts.push({ path: change.path, reason: this.#laterChange(change.path, record) });
      plan.steps.push(this.#step(change));
      plan.marks.push({ operation: record.id, path: change.path });
    }
    return plan;
  }

  #since(record: OperationRecord, since: string | number | undefined): boolean {
    if (since === undefined) return true;
    if (typeof since === "string" && /^op-\d+$/.test(since)) return operationNumber(record.id) >= operationNumber(since);
    const moment = typeof since === "number" ? since : Date.parse(since);
    if (Number.isNaN(moment)) throw new ToolError("invalid_argument", "Niepoprawny moment: " + String(since) + ".", "Podaj identyfikator operacji (op-N) albo czas ISO 8601.");
    return record.at >= moment;
  }

  /** Łańcuch wszystkich zmian pliku od wskazanego momentu, także cofniętych i cofających; celem jest stan sprzed najstarszej. */
  #planFile(path: string, since: string | number | undefined): UndoPlan {
    const chain = this.list({ path })
      .filter((record) => record.state === "committed" && this.#since(record, since))
      .map((record) => ({ record, change: record.files.find((file) => file.path === path) }))
      .filter((item): item is { record: OperationRecord; change: FileChange } => item.change !== undefined)
      .reverse();
    const earliest = chain[0];
    const latest = chain[chain.length - 1];
    const pending = chain.filter((item) => item.change.undoneBy === null && item.record.undoes.length === 0);
    if (earliest === undefined || latest === undefined || pending.length === 0) throw new ToolError("nothing_to_undo", "Brak zmian pliku " + path + " do cofnięcia we wskazanym zakresie.");
    const marked = chain.filter((item) => item.change.undoneBy === null);
    const plan: UndoPlan = { operations: marked.map((item) => item.record.id), steps: [this.#step(earliest.change)], conflicts: [], marks: marked.map((item) => ({ operation: item.record.id, path })), chain: true };
    if (!stateMatches(latest.change)) plan.conflicts.push({ path, reason: this.#laterChange(path, latest.record) });
    return plan;
  }

  /** Wyznacza kroki cofnięcia i konflikty bez zmiany plików. */
  planUndo(selector: UndoSelector): UndoPlan {
    if (selector.kind === "file") return this.#planFile(selector.path, selector.since);
    const record = selector.kind === "operation" ? this.get(selector.id) : this.last();
    if (record === undefined) throw new ToolError("nothing_to_undo", "Brak operacji do cofnięcia w tej sesji.");
    return this.#planOperation(record);
  }

  #mark(plan: UndoPlan, by: string): void {
    for (const id of plan.operations) {
      const record = this.get(id);
      const paths = new Set(plan.marks.filter((mark) => mark.operation === id).map((mark) => mark.path));
      for (const file of record.files) if (paths.has(file.path) && file.undoneBy === null) file.undoneBy = by;
      this.save(record, "undo");
      if (record.undoes.length > 0 && !plan.chain) this.#reactivate(record);
    }
  }

  /** Cofnięcie operacji cofającej przywraca aktywność zmian, które ona cofnęła. */
  #reactivate(undo: OperationRecord): void {
    for (const id of undo.undoes) {
      const record = this.#load(id);
      if (record === null) continue;
      for (const file of record.files) if (file.undoneBy === undo.id) file.undoneBy = null;
      this.save(record, "undo");
    }
  }

  /** Cofa operację, ostatnią operację albo zmiany pliku od wskazanego momentu; konflikt przerywa cofnięcie, o ile nie podano `force`. */
  undo(selector: UndoSelector, options: { force?: boolean; tool?: string } = {}): UndoOutcome {
    const plan = this.planUndo(selector);
    if (plan.conflicts.length > 0 && options.force !== true) {
      const detail = plan.conflicts.map((conflict) => conflict.path + " — " + conflict.reason).join("; ");
      throw new ToolError("conflict", "Plik zmienił się po operacji: " + detail + ".", "Cofnij zmiany pliku od wskazanego momentu poleceniem file albo powtórz z force=true (bieżąca treść trafi do migawki).");
    }
    const meta: OperationMeta = { summary: "cofnięcie " + plan.operations.join(", "), undoes: plan.operations };
    const transaction = this.begin(options.tool === undefined ? meta : { ...meta, tool: options.tool });
    for (const step of plan.steps) {
      if (step.restore === "write" && step.source !== null) transaction.write(step.path, readFileSync(step.source), step.mode);
      else if (step.restore === "remove") transaction.remove(step.path);
      else if (step.restore === "revive" && step.source !== null) transaction.revive(step.path, step.source);
    }
    const operation = transaction.commit();
    this.#mark(plan, operation?.id ?? NOOP);
    for (const listener of restoreListeners) listener(plan.steps.map((step) => step.path), operation?.id ?? null);
    return { plan, operation };
  }
}

export { AREA as SAFETY_AREA, ChangeStore, Transaction, Observation, entryStat, stateMatches, operationNumber, moveEntry, onRestored };
export type { SafetyHost, FileAction, FileChange, OperationRecord, OperationMeta, ListFilter, UndoSelector, UndoStep, UndoConflict, UndoPlan, UndoOutcome, RestoreListener };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
