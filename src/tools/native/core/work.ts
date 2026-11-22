// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: work (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi rejestr zadań wykonywanych w tle. Przydziela kolejne
//   identyfikatory zadań, utrwala ich stan w plikach katalogu sesji, uzupełnia rekordy wczytane z
//   dysku o pola domyślne, usuwa z pamięci rekordy zadań zakończonych oraz oznacza jako utracone
//   zadania, których proces gospodarza nie istnieje.
// Zależności: moduł `node:fs` do przeglądu katalogu, kontrakt zegara, klasa błędu narzędzia i
//   typ rekordu zadania z modułu kontraktu oraz magazyn plików sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readdirSync } from "node:fs";
import type { Clock } from "./clock.ts";
import { ToolError } from "./contract.ts";
import type { WorkRecord } from "./contract.ts";
import type { SessionStore } from "./session.ts";

/** Nazwa podkatalogu sesji przechowującego pliki stanu zadań w tle. */
const WORK_DIRECTORY = "work";
const WORK_FILE = /^work-(\d+)\.json$/;
const ALLOCATION_ATTEMPTS = 1000;

function workNumber(id: string): number {
  return Number.parseInt(id.replace(/^work-/, ""), 10);
}

/**
 * Rozstrzyga, czy rekord zadania opisuje stan końcowy.
 *
 * @param record Rekord zadania w tle.
 * @returns Wartość `true`, gdy zadanie nie jest ani w kolejce, ani w trakcie wykonywania.
 */
function isFinished(record: WorkRecord): boolean {
  return record.state !== "queued" && record.state !== "running";
}

/** Rekord zadania z kompletem pól; w takiej postaci rejestr zapisuje go i zwraca wywołującemu. */
type StoredWork = Required<WorkRecord>;

/** Pola rekordu dodane po pierwszym wydaniu; rekord wczytany z dysku bez nich otrzymuje te wartości domyślne. */
const ADDED_FIELDS: Pick<StoredWork, "exitCode" | "signal" | "origin" | "role" | "actor" | "pool" | "control" | "delivery" | "delivered"> = {
  exitCode: null,
  signal: null,
  origin: "",
  role: null,
  actor: "",
  pool: "",
  control: false,
  delivery: "all",
  delivered: null,
};

/** Zbiór opcjonalnych cech zadania ustalanych przy jego utworzeniu, takich jak pochodzenie, rola i tryb doręczenia. */
type WorkTraits = Partial<Pick<StoredWork, "origin" | "role" | "actor" | "pool" | "control" | "delivery">>;

function hostAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Rejestr zadań w tle `work-N` z trwałym stanem w `$DANACO_SESSION/native/work`. */
class WorkRegistry {
  readonly #store: SessionStore;
  readonly #clock: Clock;
  readonly #records = new Map<string, WorkRecord>();
  #next: number;

  constructor(store: SessionStore, clock: Clock) {
    this.#store = store;
    this.#clock = clock;
    this.#store.area(WORK_DIRECTORY);
    this.#next = Math.max(0, ...this.#numbersOnDisk()) + 1;
  }

  /** Przydziela kolejny identyfikator; plik stanu powstaje wyłącznie, gdy numer jest wolny. */
  create(tool: string, command: string | null, priority: number, inputHash: string, traits: WorkTraits = {}): StoredWork {
    for (let attempt = 0; attempt < ALLOCATION_ATTEMPTS; attempt += 1) {
      const id = "work-" + this.#next;
      this.#next += 1;
      const record: StoredWork = {
        id,
        tool,
        command,
        state: "queued",
        priority,
        host: process.pid,
        acceptedAt: this.#clock.now(),
        startedAt: null,
        endedAt: null,
        pids: [],
        timer: false,
        note: "",
        resultPath: "",
        chars: 0,
        inputHash,
        ...ADDED_FIELDS,
        ...traits,
      };
      if (!this.#store.create(this.#file(id), JSON.stringify(record))) continue;
      this.#records.set(id, record);
      return record;
    }
    throw new ToolError("work_unavailable", "Nie udało się przydzielić identyfikatora zadania w tle.");
  }

  /**
   * Utrwala rekord zadania w pamięci oraz w pliku stanu, nadpisując poprzednią zawartość.
   *
   * @param record Rekord zadania do zapisania.
   */
  save(record: WorkRecord): void {
    this.#records.set(record.id, record);
    this.#store.write(this.#file(record.id), JSON.stringify(record));
  }

  /**
   * Zwraca rekord zadania uzupełniony o pola domyślne, pobierając go z pamięci lub wczytując z dysku.
   *
   * @param id Identyfikator zadania w postaci `work-N`.
   * @returns Rekord zadania albo `undefined`, gdy zadanie nie istnieje lub identyfikator jest niepoprawny.
   */
  get(id: string): StoredWork | undefined {
    const known = this.#records.get(id);
    if (known !== undefined) return { ...ADDED_FIELDS, ...known };
    return /^work-\d+$/.test(id) ? this.#load(id) : undefined;
  }

  /** Usuwa z pamięci rekord zadania zakończonego; plik stanu usuwa wywołujący. */
  forget(id: string): boolean {
    const known = this.#records.get(id);
    if (known === undefined || !isFinished(known)) return false;
    return this.#records.delete(id);
  }

  /** Zwraca wszystkie znane zadania, łącząc rekordy z pamięci i z dysku, uporządkowane rosnąco według numeru. */
  list(): StoredWork[] {
    const ids = new Set([...this.#records.keys(), ...this.#numbersOnDisk().map((number) => "work-" + number)]);
    return [...ids]
      .sort((left, right) => workNumber(left) - workNumber(right))
      .flatMap((id) => this.get(id) ?? []);
  }

  /** Oznacza jako utracone zadania niezakończone, których proces gospodarza już nie istnieje. */
  recoverLost(): StoredWork[] {
    const lost: StoredWork[] = [];
    for (const record of this.list()) {
      if (isFinished(record) || record.host === process.pid || hostAlive(record.host)) continue;
      const updated: StoredWork = { ...record, state: "lost", endedAt: this.#clock.now() };
      this.#store.write(this.#file(record.id), JSON.stringify(updated));
      lost.push(updated);
    }
    return lost;
  }

  #file(id: string): string {
    return WORK_DIRECTORY + "/" + id + ".json";
  }

  #load(id: string): StoredWork | undefined {
    try {
      const text = this.#store.read(this.#file(id));
      return text === null ? undefined : { ...ADDED_FIELDS, ...(JSON.parse(text) as WorkRecord) };
    } catch {
      return undefined;
    }
  }

  #numbersOnDisk(): number[] {
    return readdirSync(this.#store.path(WORK_DIRECTORY)).flatMap((name) => {
      const match = WORK_FILE.exec(name);
      return match === null ? [] : [Number.parseInt(match[1] ?? "0", 10)];
    });
  }
}

export { WORK_DIRECTORY, WorkRegistry, isFinished };
export type { StoredWork, WorkTraits };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
