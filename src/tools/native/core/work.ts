// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readdirSync } from "node:fs";
import type { Clock } from "./clock.ts";
import { ToolError } from "./contract.ts";
import type { WorkRecord } from "./contract.ts";
import type { SessionStore } from "./session.ts";

const WORK_DIRECTORY = "work";
const WORK_FILE = /^work-(\d+)\.json$/;
const ALLOCATION_ATTEMPTS = 1000;

function workNumber(id: string): number {
  return Number.parseInt(id.replace(/^work-/, ""), 10);
}

function isFinished(record: WorkRecord): boolean {
  return record.state !== "queued" && record.state !== "running";
}

/** Pola rekordu dodane po pierwszym wydaniu; rekord z dysku bez nich dostaje wartości domyślne. */
/** Rekord z kompletem pól; taki zapisuje i zwraca rejestr. */
type StoredWork = Required<WorkRecord>;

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

  save(record: WorkRecord): void {
    this.#records.set(record.id, record);
    this.#store.write(this.#file(record.id), JSON.stringify(record));
  }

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
