// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/store.ts
// Responsibility:   moduł przechowuje stan zadań jednej sesji w pliku JSON, zapewnia odczyt z kopią w pamięci procesu sprawdzaną znacznikiem pliku, zapis atomowy pod blokadą pliku oraz transakcyjną zmianę stanu z zapisem historii i zabezpieczeniem przed porzuconą blokadą.
// Dependencies:     moduł korzysta z warstwy narzędzi natywnych, modułu model oraz z modułów systemu plików node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { closeSync, fsyncSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { EnvSource, SessionAccess } from "../core/index.ts";
import { AREA, readTasksSettings, sortIds } from "./model.ts";
import type { StoreState, TaskRecord, TasksSettings } from "./model.ts";

/** To minimalny kontekst magazynu: katalog sesji, zegar i środowisko. */
interface StoreHost {
  session: SessionAccess;
  clock: { now(): number };
  env: EnvSource;
}

/** To zapis pliku stanu; domyślnie atomowy, przy usunięciach transakcja warstwy bezpieczeństwa. */
type StateWriter = (path: string, text: string) => void;

/** Hak po zapisie stanu (tablica dla Operatora); zwraca ostrzeżenia do wyniku narzędzia. */
type SavedHook = (state: StoreState, now: number) => string[];

/** To wynik zmiany magazynu: wartość zwracana, nowy stan, znacznik zmiany oraz ostrzeżenia. */
interface Mutation<T> {
  value: T;
  state: StoreState;
  changed: boolean;
  warnings: string[];
}

interface CacheEntry {
  signature: string;
  state: StoreState;
  body: string;
}

/** To nazwa pliku magazynu zadań. */
const STORE_FILE = "store.json";
const LOCK_PAUSE_MS = 5;
const CACHE = new Map<string, CacheEntry>();
const PAUSE = new Int32Array(new SharedArrayBuffer(4));

function freshState(): StoreState {
  return { version: 1, rev: 0, next: 1, tasks: {}, trash: [] };
}

/** To treść stanu bez rewizji: jedno zadanie w wierszu, kolejność numerów rosnąca. */
function stateBody(state: StoreState): string {
  const rows = sortIds(Object.keys(state.tasks)).map((id) => JSON.stringify(id) + ":" + JSON.stringify(state.tasks[id]));
  return '"next":' + String(state.next) + ',"tasks":{\n' + rows.join(",\n") + '\n},"trash":' + JSON.stringify(state.trash);
}

function stateText(state: StoreState, body: string): string {
  return '{"version":1,"rev":' + String(state.rev) + "," + body + "}\n";
}

function fileSignature(path: string): string {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat === undefined ? "brak" : String(stat.mtimeMs) + ":" + String(stat.size) + ":" + String(stat.ino);
}

/** Zapis przez plik tymczasowy, `fsync` i zmianę nazwy; błąd nie zostawia pliku częściowego. */
function atomicWrite(path: string, text: string): void {
  const temporary = path + "." + String(process.pid) + ".tmp";
  const descriptor = openSync(temporary, "w", 0o600);
  try {
    writeSync(descriptor, text, null, "utf8");
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
}

function parseState(text: string): StoreState | null {
  try {
    const parsed = JSON.parse(text) as Partial<StoreState>;
    if (typeof parsed !== "object" || parsed === null || typeof parsed.rev !== "number" || typeof parsed.next !== "number") return null;
    if (typeof parsed.tasks !== "object" || parsed.tasks === null || !Array.isArray(parsed.trash)) return null;
    return { version: 1, rev: parsed.rev, next: parsed.next, tasks: parsed.tasks, trash: parsed.trash };
  } catch {
    return null;
  }
}

/** Znacznik startu procesu z `/proc`; pusty napis, gdy system go nie udostępnia. */
function startMark(pid: number): string {
  try {
    return readFileSync("/proc/" + String(pid) + "/stat", "utf8").split(") ").at(-1)?.split(" ")[19] ?? "";
  } catch {
    return "";
  }
}

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * To magazyn zadań jednej sesji w `$DANACO_SESSION/native/tasks/store.json`. Odczyt korzysta z kopii w pamięci
 * procesu sprawdzanej jednym wywołaniem `stat`; blokada pliku obowiązuje wyłącznie przy zapisie.
 */
class TaskStore {
  readonly path: string;
  readonly directory: string;
  readonly settings: TasksSettings;
  readonly #clock: { now(): number };
  readonly #lockPath: string;
  #warnings: string[] = [];
  #onSaved: SavedHook | null = null;

  constructor(host: StoreHost) {
    this.directory = host.session.area(AREA);
    this.path = join(this.directory, STORE_FILE);
    this.#lockPath = this.path + ".lock";
    this.settings = readTasksSettings(host.env);
    this.#clock = host.clock;
  }

  /** Rejestruje hak wywoływany po każdym zapisie stanu. */
  onSaved(hook: SavedHook): void {
    this.#onSaved = hook;
  }

  now(): number {
    return this.#clock.now();
  }

  /**
   * Stan bieżący; obiekt jest wspólny dla procesu i służy wyłącznie do odczytu. Zmiana pliku poza magazynem
   * (cofnięcie przez `Undo`, inny proces sesji) odświeża tablicę przy tym odczycie.
   */
  read(): StoreState {
    const signature = fileSignature(this.path);
    const cached = CACHE.get(this.path);
    if (cached !== undefined && cached.signature === signature) return cached.state;
    const state = signature === "brak" ? freshState() : this.#load();
    CACHE.set(this.path, { signature: fileSignature(this.path), state, body: stateBody(state) });
    if (cached !== undefined && this.#onSaved !== null) this.#warnings.push(...this.#onSaved(state, this.#clock.now()));
    return state;
  }

  #load(): StoreState {
    const state = parseState(readFileSync(this.path, "utf8"));
    if (state !== null) return state;
    const aside = this.path + ".corrupt";
    renameSync(this.path, aside);
    this.#warnings.push("uszkodzony plik stanu odłożono: " + aside);
    return freshState();
  }

  #lockAbandoned(): boolean {
    try {
      const [holder = "", mark = ""] = readFileSync(this.#lockPath, "utf8").trim().split(" ");
      if (holder === "") return false;
      const pid = Number(holder);
      if (pid === process.pid || !processExists(pid)) return true;
      const current = startMark(pid);
      return mark !== "" && current !== "" && mark !== current;
    } catch {
      return false;
    }
  }

  #lock(): () => void {
    const attempts = Math.floor(this.settings.lockWaitMs / LOCK_PAUSE_MS) + 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const descriptor = openSync(this.#lockPath, "wx", 0o600);
        writeSync(descriptor, String(process.pid) + " " + startMark(process.pid));
        closeSync(descriptor);
        return () => unlinkSync(this.#lockPath);
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
        if (this.#lockAbandoned()) unlinkSync(this.#lockPath);
        else Atomics.wait(PAUSE, 0, 0, LOCK_PAUSE_MS);
      }
    }
    throw new ToolError("busy", "Magazyn zadań jest zajęty przez inny proces.", "Ponów wywołanie.");
  }

  /**
   * Zmienia stan pod blokadą pliku na kopii świeżego stanu. Wyjątek w `change` nie zapisuje niczego
   * (wszystko albo nic); zmiana bez różnic nie podnosi rewizji i nie dotyka pliku.
   */
  mutate<T>(change: (state: StoreState, now: number) => T, writer: StateWriter = atomicWrite): Mutation<T> {
    const release = this.#lock();
    try {
      const base = this.read();
      const baseBody = (CACHE.get(this.path) as CacheEntry).body;
      const draft = structuredClone(base);
      draft.rev = base.rev + 1;
      const now = this.#clock.now();
      const value = change(draft, now);
      if (draft.trash.length > this.settings.trashKeep) draft.trash.splice(0, draft.trash.length - this.settings.trashKeep);
      const body = stateBody(draft);
      if (body === baseBody) return { value, state: base, changed: false, warnings: this.takeWarnings() };
      writer(this.path, stateText(draft, body));
      CACHE.set(this.path, { signature: fileSignature(this.path), state: draft, body });
      if (this.#onSaved !== null) this.#warnings.push(...this.#onSaved(draft, now));
      return { value, state: draft, changed: true, warnings: this.takeWarnings() };
    } finally {
      release();
    }
  }

  /** Ostrzeżenia zebrane od ostatniego odczytu; lista jest zerowana. */
  takeWarnings(): string[] {
    const warnings = this.#warnings;
    this.#warnings = [];
    return warnings;
  }
}

/** To zadanie o podanym numerze albo błąd `not_found`. */
function requireTask(state: StoreState, id: string): TaskRecord {
  const task = state.tasks[id];
  if (task === undefined) throw new ToolError("not_found", "Brak zadania #" + id + ".", "Numery zadań podaje TaskList.");
  return task;
}

/** To wszystkie wskazane zadania albo jeden błąd `not_found` z kompletem brakujących numerów. */
function requireTasks(state: StoreState, ids: readonly string[]): TaskRecord[] {
  const missing = ids.filter((id) => state.tasks[id] === undefined);
  if (missing.length > 0) throw new ToolError("not_found", "Brak zadań: " + missing.map((id) => "#" + id).join(" ") + ".", "Numery zadań podaje TaskList.");
  return ids.map((id) => state.tasks[id] as TaskRecord);
}

export { TaskStore, atomicWrite, startMark, requireTask, requireTasks, STORE_FILE };
export type { StoreHost, StateWriter, SavedHook, Mutation };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
