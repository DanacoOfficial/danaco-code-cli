// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magazynu zadań cyklicznych. Odpowiada za trwały plik JSON w katalogu `cron` sesji,
// transakcje pod blokadą plikową, atomowy zapis oraz odkładanie uszkodzonego pliku.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { acquireLock } from "./locks.ts";
import type { CronSettings } from "./settings.ts";
import { formatFileStamp } from "./time.ts";

// --- Kształt zadania i akcji ---
/** Stan zadania: aktywne, zakończone limitem uruchomień albo wygasłe. */
type JobState = "active" | "completed" | "expired";

/** Akcja bash: polecenie, limit czasu, znacznik zgody i opcjonalny katalog roboczy (rozwiązany). */
interface BashAction {
  type: "bash";
  command: string;
  timeout_s: number;
  confirmed: true;
  cwd?: string;
}

/** Akcja komunikatu: tekst dopisywany do skrzynki sesji. */
interface MessageAction {
  type: "message";
  text: string;
}

/** Akcja zadania: polecenie bash albo komunikat. */
type CronAction = BashAction | MessageAction;

/**
 * Zapisane zadanie cykliczne. Czasy są lokalne bez strefy (`YYYY-MM-DDTHH:MM:SS`), puste pole
 * `last_run`/`expires` to brak wartości, `max_runs` równe `null` to brak limitu, `last_exit`
 * pojawia się po pierwszym zakończonym poleceniu.
 */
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

// --- Błąd magazynu ---
/** Magazyn jest nieczytelny (uszkodzony JSON); transakcja kończy się bez nadpisania pliku. */
class StoreError extends Error {
  /** Tworzy błąd magazynu z komunikatem. */
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

// --- Dokument w trakcie transakcji ---
/** Zawartość magazynu w transakcji: lista zadań i licznik identyfikatorów `seq`. */
class Document {
  seq: number;
  jobs: CronJob[];

  /** Buduje dokument z surowych danych pliku magazynu. */
  constructor(data: Record<string, unknown>) {
    this.seq = Number.isFinite(Number(data["seq"])) ? Math.floor(Number(data["seq"])) : 0;
    const raw = Array.isArray(data["jobs"]) ? (data["jobs"] as unknown[]) : [];
    this.jobs = raw.filter((job): job is CronJob => typeof job === "object" && job !== null && !Array.isArray(job) && "id" in job);
  }

  /** Nadaje kolejny identyfikator `cron-N`. */
  nextId(): string {
    this.seq += 1;
    return "cron-" + this.seq;
  }

  /** Znajduje zadanie po identyfikatorze albo zwraca `undefined`. */
  find(jobId: string): CronJob | undefined {
    return this.jobs.find((job) => job.id === jobId);
  }

  /** Zwraca zadania w stanie `active`. */
  active(): CronJob[] {
    return this.jobs.filter((job) => job.state === "active");
  }

  /** Zrzut dokumentu do zapisu: wersja 1, licznik i zadania. */
  dump(): Record<string, unknown> {
    return { version: 1, seq: this.seq, jobs: this.jobs };
  }
}

// --- Prawa plików i katalogów ---
/** Prawa katalogów magazynu (konto i grupa sesji). */
const DIRECTORY_MODE = 0o770;
/** Prawa plików magazynu (tylko konto). */
const FILE_MODE = 0o600;

// --- Magazyn ---
/**
 * Magazyn zadań jednej sesji. Katalog `cron` powstaje przy pierwszej transakcji, plik `jobs.json`
 * przy pierwszej zmianie; transakcje są wyłączne w procesie i między procesami.
 */
class CronStore {
  readonly #sessionDir: string;
  readonly #settings: CronSettings;
  readonly #now: () => number;
  #busy = false;

  /** Wiąże magazyn z katalogiem sesji, ustawieniami i źródłem czasu. */
  constructor(sessionDir: string, settings: CronSettings, now: () => number) {
    this.#sessionDir = sessionDir;
    this.#settings = settings;
    this.#now = now;
  }

  /** Katalog sesji, w którym leży magazyn i skrzynka. */
  get sessionDir(): string {
    return this.#sessionDir;
  }

  /** Katalog magazynu `<sesja>/cron`; z `create` tworzy go z prawami 0770. */
  directory(create = false): string {
    const path = join(this.#sessionDir, "cron");
    if (create) mkdirSync(path, { recursive: true, mode: DIRECTORY_MODE });
    return path;
  }

  /** Ścieżka skrzynki sesji `inbox.jsonl`. */
  inboxPath(): string {
    return join(this.#sessionDir, "inbox.jsonl");
  }

  /**
   * Wykonuje transakcję: blokada, odczyt, modyfikacja dokumentu i atomowy zapis, gdy zawartość się
   * zmieniła. Wyjątek z `fn` przerywa transakcję bez zapisu. Transakcja zagnieżdżona jest błędem
   * programu.
   */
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

  /** Kopia wszystkich zadań bez modyfikacji magazynu (poza utworzeniem katalogu). */
  snapshot(): CronJob[] {
    return this.transaction((document) => document.jobs.map((job) => ({ ...job })));
  }

  /**
   * Czyta plik magazynu: brak pliku i pusty plik to pusty magazyn; uszkodzony JSON albo wartość
   * niebędąca obiektem jest odkładana jako `jobs.json.corrupt-<czas>` (z przyrostkiem liczby, gdy
   * taka nazwa już istnieje) i zgłaszana jako `StoreError`.
   */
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

  /** Zapisuje dokument atomowo: plik tymczasowy z prawami 0600 i `rename`. */
  #write(path: string, data: Record<string, unknown>): void {
    const temp = path + "." + process.pid + ".tmp";
    writeFileSync(temp, JSON.stringify(data, null, 1), { encoding: "utf8", mode: FILE_MODE });
    renameSync(temp, path);
  }
}

export { CronStore, Document, StoreError, DIRECTORY_MODE, FILE_MODE };
export type { BashAction, CronAction, CronJob, JobState, MessageAction };
