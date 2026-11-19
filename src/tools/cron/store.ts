// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Trwały plik JSON zadań sesji: transakcje pod blokadą, zapis atomowy, odkładanie uszkodzonego pliku.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquireLock } from "./locks.ts";
import type { CronSettings } from "./settings.ts";
import { formatFileStamp } from "./time.ts";

/** Stan: aktywne, zakończone limitem uruchomień, wygasłe. */
type JobState = "active" | "completed" | "expired";

interface BashAction {
  type: "bash";
  command: string;
  timeout_s: number;
  confirmed: true;
  cwd?: string;
}

interface MessageAction {
  type: "message";
  text: string;
}

type CronAction = BashAction | MessageAction;

/** Zadanie; czasy lokalne bez strefy, puste pola i `max_runs: null` oznaczają brak wartości. */
interface CronJob {
  id: string;
  name: string;
  schedule: string;
  action: CronAction;
  state: JobState;
  created: string;
  next_run: string;
  last_run: string;
  runs: number;
  max_runs: number | null;
  expires: string;
  last_exit?: number;
}

/** Magazyn jest nieczytelny; transakcja kończy się bez nadpisania pliku. */
class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

/** Zawartość magazynu w transakcji: zadania i licznik `seq`. */
class Document {
  seq: number;
  jobs: CronJob[];

  constructor(data: Record<string, unknown>) {
    this.seq = Number.isFinite(Number(data["seq"])) ? Math.floor(Number(data["seq"])) : 0;
    const raw = Array.isArray(data["jobs"]) ? (data["jobs"] as unknown[]) : [];
    this.jobs = raw.filter((job): job is CronJob => typeof job === "object" && job !== null && !Array.isArray(job) && "id" in job);
  }

  nextId(): string {
    this.seq += 1;
    return "cron-" + this.seq;
  }

  find(jobId: string): CronJob | undefined {
    return this.jobs.find((job) => job.id === jobId);
  }

  active(): CronJob[] {
    return this.jobs.filter((job) => job.state === "active");
  }

  dump(): Record<string, unknown> {
    return { version: 1, seq: this.seq, jobs: this.jobs };
  }
}

// Prawa katalogów magazynu (konto i grupa sesji) oraz plików (tylko konto).
const DIRECTORY_MODE = 0o770;
const FILE_MODE = 0o600;

/** Magazyn zadań jednej sesji; transakcje są wyłączne w procesie i między procesami. */
class CronStore {
  readonly #sessionDir: string;
  readonly #settings: CronSettings;
  readonly #now: () => number;
  #busy = false;

  constructor(sessionDir: string, settings: CronSettings, now: () => number) {
    this.#sessionDir = sessionDir;
    this.#settings = settings;
    this.#now = now;
  }

  get sessionDir(): string {
    return this.#sessionDir;
  }

  /** Katalog magazynu `<sesja>/cron`; z `create` tworzy go z prawami 0770. */
  directory(create = false): string {
    const path = join(this.#sessionDir, "cron");
    if (create) mkdirSync(path, { recursive: true, mode: DIRECTORY_MODE });
    return path;
  }

  inboxPath(): string {
    return join(this.#sessionDir, "inbox.jsonl");
  }

  /** Transakcja pod blokadą; zapis tylko po zmianie zawartości, wyjątek z `fn` go blokuje. */
  transaction<T>(fn: (document: Document) => T): T {
    if (this.#busy) throw new StoreError("nested cron store transaction");
    const root = this.directory(true);
    const lock = acquireLock(join(root, "jobs.lock"), this.#settings.lockWaitMs, this.#settings.lockRetryMs);
    this.#busy = true;
    try {
      const path = join(root, "jobs.json");
      const document = new Document(this.#read(path));
      const before = JSON.stringify(document.dump());
      const result = fn(document);
      if (JSON.stringify(document.dump()) !== before) this.#write(path, document.dump());
      return result;
    } finally {
      this.#busy = false;
      lock.release();
    }
  }

  /** Kopia wszystkich zadań bez modyfikacji magazynu. */
  snapshot(): CronJob[] {
    return this.transaction((document) => document.jobs.map((job) => ({ ...job })));
  }

  /** Brak lub pusty plik to pusty magazyn; uszkodzony jest odkładany jako `jobs.json.corrupt-<czas>`. */
  #read(path: string): Record<string, unknown> {
    let content: string;
    try {
      content = readFileSync(path, "utf8");
    } catch {
      return {};
    }
    if (content.trim() === "") return {};
    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch {
      data = null;
    }
    if (typeof data === "object" && data !== null && !Array.isArray(data)) return data as Record<string, unknown>;
    const base = path + ".corrupt-" + formatFileStamp(this.#now()) + "-" + String(this.#now() % 1000).padStart(3, "0");
    let kept = base;
    for (let suffix = 1; existsSync(kept); suffix++) kept = base + "-" + suffix;
    try {
      renameSync(path, kept);
    } catch {
      kept = path;
    }
    throw new StoreError("The cron job store is corrupted; the file was kept as " + kept + " and the store starts empty.");
  }

  #write(path: string, data: Record<string, unknown>): void {
    const temp = path + "." + process.pid + ".tmp";
    writeFileSync(temp, JSON.stringify(data, null, 1), { encoding: "utf8", mode: FILE_MODE });
    renameSync(temp, path);
  }
}

export { CronStore, Document, StoreError, DIRECTORY_MODE, FILE_MODE };
export type { BashAction, CronAction, CronJob, JobState, MessageAction };
