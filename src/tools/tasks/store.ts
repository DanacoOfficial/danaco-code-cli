// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu zadań sesji. Odpowiada za plik stanu JSON: odczyt bez blokady, zmianę pod
// blokadą pliku na świeżo wczytanym stanie, zapis atomowy, odkładanie uszkodzonego pliku,
// numerację z uwzględnieniem kopii Code CLI oraz haki po zapisie.

import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { sleep } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";
import { SCHEMA_VERSION, blocksMap, publicView } from "./graph.ts";
import type { StoreState, TaskMap, TaskView } from "./graph.ts";
import { NativeMirror, atomicWrite } from "./mirror.ts";
import { applyCreate, applyUpdate } from "./mutations.ts";
import type { ChangeFlag, CreateResult, MutationLimits, UpdateResult } from "./mutations.ts";
import type { TasksSettings } from "./settings.ts";
import { CREATE_KEYS, SINGLE_ONLY, UPDATE_KEYS, normalize } from "./validation.ts";

// --- Opcje i wyniki magazynu ---
/** Hak po zapisie: dostaje pełny stan i zwraca ostrzeżenia do wyniku narzędzia. */
type ChangeHook = (state: StoreState) => string[];

/** Opcje magazynu: ścieżka pliku, ustawienia, zegar, katalog kopii Code CLI i hak po zapisie. */
interface StoreOptions {
  path: string;
  settings: TasksSettings;
  clock: Clock;
  native?: string;
  onChange?: ChangeHook;
}

/** Metadane zapisanej zmiany: rewizja magazynu i ostrzeżenia. */
interface MutationMeta {
  rev: number;
  warnings: string[];
}

/** Wynik tworzenia z metadanymi zapisu. */
type CreateOutcome = CreateResult & MutationMeta;

/** Wynik zmiany z metadanymi zapisu. */
type UpdateOutcome = UpdateResult & MutationMeta;

// --- Kody błędów I/O ---
/** Kod błędu pliku stanu: `permission` dla braku uprawnień, inaczej `not_found`. */
function ioCode(error: unknown): string {
  const code = (error as { code?: string }).code;
  return code === "EACCES" || code === "EPERM" ? "permission" : "not_found";
}

/** Powód systemowy błędu do komunikatu. */
function reason(error: unknown): string {
  const code = (error as { code?: string }).code;
  return code ?? (error instanceof Error ? error.name : String(error));
}

// --- Magazyn ---
/**
 * Magazyn zadań jednej sesji. Odczyt nie blokuje (zapis jest atomowy); zmiana działa w sekcji
 * krytycznej z blokadą pliku `.lock` i kolejką w procesie. Błąd haka po zapisie nie cofa zmiany.
 */
class TaskStore {
  readonly #path: string;
  readonly #lockPath: string;
  readonly #settings: TasksSettings;
  readonly #clock: Clock;
  readonly #mirror: NativeMirror | null;
  readonly #onChange: ChangeHook | undefined;
  #queue: Promise<void> = Promise.resolve();

  /** Tworzy magazyn dla pliku stanu, ustawień, zegara, kopii i haka zapisu. */
  constructor(options: StoreOptions) {
    this.#path = options.path;
    this.#lockPath = options.path + ".lock";
    this.#settings = options.settings;
    this.#clock = options.clock;
    this.#mirror = options.native ? new NativeMirror(options.native) : null;
    this.#onChange = options.onChange;
  }

  /** Ścieżka pliku stanu. */
  get path(): string {
    return this.#path;
  }

  /** Limity mutacji wyliczone z ustawień. */
  #limits(): MutationLimits {
    return { maxTasks: Math.max(1, this.#settings.MAX), historyKeep: Math.max(1, this.#settings.HISTORY_KEEP), tagsMax: this.#settings.TAGS_MAX, metadataMaxChars: this.#settings.METADATA_MAX_CHARS };
  }

  /** Czas zegara w sekundach epoki. */
  #now(): number {
    return this.#clock.now() / 1000;
  }

  /** Stan świeży magazynu bez zadań. */
  #fresh(): StoreState {
    return { version: SCHEMA_VERSION, rev: 0, next_id: 1, tasks: {}, native: {} };
  }

  /** Wczytuje stan z pliku; przy `repair` plik z niepoprawnym JSON odkłada na bok. */
  #load(repair = false): StoreState {
    let raw: string;
    try {
      raw = readFileSync(this.#path, "utf8");
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return this.#fresh();
      throw new ToolError(ioCode(error), "The task state file is unreadable: " + reason(error) + ".", "Repeat the call; the state file has not been changed.");
    }
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      if (!repair)
        throw new ToolError("invalid_argument", "The task state file contains invalid JSON; it will be moved aside on the next change.", "The file is moved aside on the next task change of this session (TaskCreate or TaskUpdate); reading does not repair it.");
      const aside = this.#path + ".corrupt-" + Math.floor(this.#now());
      try {
        renameSync(this.#path, aside);
      } catch (error) {
        throw new ToolError(ioCode(error), "The task state file contains invalid JSON and could not be moved aside: " + reason(error) + ".");
      }
      throw new ToolError("invalid_argument", "The task state file was corrupt and has been moved aside; session tasks start over.", "Repeat the call; a copy of the corrupt file lies next to the state file.");
    }
    if (typeof data !== "object" || data === null || Array.isArray(data) || typeof (data as StoreState).tasks !== "object" || (data as StoreState).tasks === null || Array.isArray((data as StoreState).tasks))
      throw new ToolError("invalid_argument", "The task state file has an invalid structure.");
    return { ...this.#fresh(), ...(data as Partial<StoreState>) } as StoreState;
  }

  /** Zapisuje stan atomowo do pliku. */
  #save(data: StoreState): void {
    atomicWrite(this.#path, JSON.stringify(data));
  }

  /** Zajmuje blokadę pliku stanu i zwraca funkcję zwalniającą; po limicie czasu błąd `busy`. */
  async #acquireLock(): Promise<() => void> {
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o770 });
    const started = this.#clock.monotonicNow();
    for (;;) {
      if (this.#tryLock()) return () => this.#releaseLock();
      if (this.#lockIsStale()) {
        this.#releaseLock();
        continue;
      }
      if (this.#clock.monotonicNow() - started > this.#settings.LOCK_TIMEOUT_MS) throw new ToolError("busy", "The task state file is locked by another process.", "Repeat the call in a moment.");
      await sleep(this.#settings.LOCK_RETRY_MS, this.#clock);
    }
  }

  /** Próbuje utworzyć plik blokady; zajęta blokada daje fałsz. */
  #tryLock(): boolean {
    try {
      const fd = openSync(this.#lockPath, "wx", 0o660);
      writeSync(fd, String(this.#clock.now()), null, "utf8");
      closeSync(fd);
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === "EEXIST") return false;
      throw new ToolError(ioCode(error), "The task state lock could not be created: " + reason(error) + ".");
    }
  }

  /** Czy plik blokady jest porzucony albo nieczytelny. */
  #lockIsStale(): boolean {
    let stamp = Number.NaN;
    try {
      stamp = Number(readFileSync(this.#lockPath, "utf8").trim());
    } catch (error) {
      return (error as { code?: string }).code !== "ENOENT";
    }
    return !Number.isFinite(stamp) || this.#clock.now() - stamp > this.#settings.LOCK_STALE_MS;
  }

  /** Usuwa plik blokady. */
  #releaseLock(): void {
    try {
      unlinkSync(this.#lockPath);
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
    }
  }

  async #mutate<T>(fn: (data: StoreState, now: number, flag: ChangeFlag) => T): Promise<T & MutationMeta> {
    const previous = this.#queue;
    let release = (): void => {};
    this.#queue = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      const unlock = await this.#acquireLock();
      try {
        return this.#mutateLocked(fn);
      } finally {
        unlock();
      }
    } finally {
      release();
    }
  }

  #mutateLocked<T>(fn: (data: StoreState, now: number, flag: ChangeFlag) => T): T & MutationMeta {
    const data = this.#load(true);
    if (this.#mirror) data.next_id = Math.max(data.next_id, this.#mirror.floor() + 1);
    const now = this.#now();
    const flag: ChangeFlag = { changed: false };
    const result = fn(data, now, flag);
    let warnings: string[] = [];
    if (flag.changed) {
      data.rev += 1;
      const changed = new Set(Object.keys(data.tasks).filter((id) => data.tasks[id]!.grev === "pending"));
      for (const id of changed) data.tasks[id]!.grev = data.rev;
      if (this.#mirror) {
        try {
          const synced = this.#mirror.sync(data.tasks, data.native, changed);
          data.native = synced.recorded;
          warnings = synced.warnings;
        } catch (error) {
          warnings = ["the mirror in the Code CLI store was not created: " + reason(error)];
        }
      }
      this.#save(data);
      if (this.#onChange) {
        try {
          warnings = [...warnings, ...this.#onChange(data)];
        } catch (error) {
          warnings.push("the task board was not refreshed: " + (error instanceof Error ? error.name + ": " + error.message : String(error)));
        }
      }
    }
    return { ...result, rev: data.rev, warnings };
  }

  // --- Odczyt ---
  /** Świeży stan bez blokady; brak pliku daje stan pusty. */
  snapshot(): StoreState {
    return this.#load();
  }

  /** Słownik zadań ze świeżego stanu. */
  tasks(): TaskMap {
    return this.#load().tasks;
  }

  /** Widoki zadań o podanych numerach; brakujące numery są błędem `not_found`. */
  get(ids: string[], history: number | null = 0): TaskView[] {
    const tasks = this.tasks();
    const blocks = blocksMap(tasks);
    const missing = ids.filter((id) => !(id in tasks));
    if (missing.length > 0) throw new ToolError("not_found", "No such tasks: " + missing.join(", ") + ".", "List tasks with TaskList.");
    return ids.map((id) => publicView(tasks[id]!, tasks, blocks, history));
  }

  // --- Tworzenie i zmiana ---
  /**
   * Tworzy zadania wsadu (wszystko albo nic); `ref` w `blockedBy`, `blocks` i `parent_id` wskazuje
   * zadanie z tego wsadu. Zwraca numery, duplikaty, mapę ref, rewizję i ostrzeżenia.
   */
  async create(specs: unknown, dedupe = false): Promise<CreateOutcome> {
    if (!Array.isArray(specs) || specs.length === 0) throw new ToolError("invalid_argument", "The task batch must be a non-empty list.");
    const prepared = specs.map((spec) => normalize(spec, CREATE_KEYS, true, this.#settings));
    const refs = prepared.map((p) => p["ref"]).filter((ref) => typeof ref === "string" && ref.length > 0) as string[];
    if (new Set(refs).size !== refs.length) throw new ToolError("invalid_argument", "Values of ref in a batch must be unique.");
    return this.#mutate((data, now, flag) => applyCreate(data, prepared, dedupe, now, this.#limits(), flag));
  }

  /**
   * Zmienia jedno albo wiele zadań; `status: deleted` usuwa zadanie. Pola `subject` i
   * `description` oraz `expect_rev` dotyczą tylko pojedynczego zadania.
   */
  async update(ids: string[], changes: unknown, expectRev: number | null = null): Promise<UpdateOutcome> {
    if (ids.length === 0) throw new ToolError("invalid_argument", "No task identifiers to change.");
    const clean = normalize(changes, UPDATE_KEYS, false, this.#settings);
    if (ids.length > 1) {
      const single = SINGLE_ONLY.filter((key) => key in clean);
      if (single.length > 0) throw new ToolError("invalid_argument", "Fields " + single.join(", ") + " are changed one task at a time; " + ids.length + " tasks given.");
      if (expectRev !== null) throw new ToolError("invalid_argument", "Field expect_rev applies to a single task.");
    }
    return this.#mutate((data, now, flag) => applyUpdate(data, ids, clean, expectRev, now, this.#limits(), flag));
  }
}

export { TaskStore, ioCode };
export type { StoreOptions, ChangeHook, CreateOutcome, UpdateOutcome, MutationMeta };
