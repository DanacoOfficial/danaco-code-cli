// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { ToolError, sealedFile } from "../core/index.ts";
import type { Clock, EnvSource, SealedFile, SessionAccess } from "../core/index.ts";
import { emptyState, parseState } from "./model.ts";
import type { PromptItem, QueueLimits, QueueState } from "./model.ts";

/** Obszar programu w katalogu sesji: `$DANACO_SESSION/native/prompt-query`. */
const AREA = "prompt-query";
const STATE_FILE = "queue.json";
const LOCK_FILE = "queue.lock";
const RELEASED_DIRECTORY = "released";
const SETTINGS_PREFIX = "DANACO_TOOLS_PROMPT_QUERY_";
const RETRY_MS = 10;

interface StoreSettings extends QueueLimits {
  lockTimeoutMs: number;
  lockStaleMs: number;
}

const DEFAULT_SETTINGS: StoreSettings = { queueMax: 500, contentMax: 100_000, historyMax: 1000, lockTimeoutMs: 5000, lockStaleMs: 30_000 };

function numberSetting(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[SETTINGS_PREFIX + name] ?? "").trim();
  const value = Number(raw);
  return raw !== "" && Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Ustawienia Operatora ze zmiennych `DANACO_TOOLS_PROMPT_QUERY_<NAZWA>`; wartość błędna daje domyślną. */
function readStoreSettings(env: EnvSource): StoreSettings {
  return {
    queueMax: numberSetting(env, "QUEUE_MAX", DEFAULT_SETTINGS.queueMax),
    contentMax: numberSetting(env, "CONTENT_MAX", DEFAULT_SETTINGS.contentMax),
    historyMax: numberSetting(env, "HISTORY_MAX", DEFAULT_SETTINGS.historyMax),
    lockTimeoutMs: numberSetting(env, "LOCK_TIMEOUT_MS", DEFAULT_SETTINGS.lockTimeoutMs),
    lockStaleMs: numberSetting(env, "LOCK_STALE_MS", DEFAULT_SETTINGS.lockStaleMs),
  };
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Trwały stan kolejki w katalogu sesji: zapis atomowy pod pieczęcią stanu Operatora i blokada między procesami. */
class QueueStore {
  readonly settings: StoreSettings;
  readonly statePath: string;
  readonly lockPath: string;
  readonly #session: SessionAccess;
  readonly #clock: Clock;
  readonly #sealed: SealedFile;

  constructor(session: SessionAccess, clock: Clock, env: EnvSource) {
    this.#session = session;
    this.#clock = clock;
    this.settings = readStoreSettings(env);
    session.area(AREA);
    this.statePath = session.path(AREA, STATE_FILE);
    this.lockPath = session.path(AREA, LOCK_FILE);
    this.#sealed = sealedFile(session, AREA + "/" + STATE_FILE);
  }

  /** Bieżący stan po weryfikacji pieczęci; plik zmieniony poza uprawnionym kodem jest zastępowany wersją zapieczętowaną. */
  read(): QueueState {
    const text = this.#sealed.read();
    if (text === null) return emptyState();
    const state = parseState(text);
    if (state === null) throw new ToolError("state_corrupt", "Plik stanu kolejki jest uszkodzony: " + this.statePath + ".", "Napraw albo usuń plik; kolejka nie została zmieniona.");
    return state;
  }

  /** Wykonuje zmianę stanu pod blokadą; wyjątek ze zmiany pozostawia plik bez zmian. */
  async transact<T>(change: (state: QueueState, now: number) => T): Promise<T> {
    await this.#acquire();
    try {
      const state = this.read();
      const result = change(state, this.#clock.now());
      this.#sealed.write(JSON.stringify(state, null, 1) + "\n");
      return result;
    } finally {
      rmSync(this.lockPath, { force: true });
    }
  }

  /** Zapisuje pełną treść wydanej pozycji; zwraca ścieżkę bezwzględną. */
  writeReleased(item: PromptItem): string {
    mkdirSync(this.#session.path(AREA, RELEASED_DIRECTORY), { recursive: true, mode: 0o700 });
    return this.#session.write(AREA + "/" + RELEASED_DIRECTORY + "/" + item.id + ".txt", item.content);
  }

  async #acquire(): Promise<void> {
    const deadline = this.#clock.monotonicNow() + this.settings.lockTimeoutMs;
    for (;;) {
      if (this.#tryLock()) return;
      this.#breakStale();
      if (this.#tryLock()) return;
      if (this.#clock.monotonicNow() >= deadline) throw new ToolError("queue_busy", "Kolejka jest zablokowana przez inny proces.", "Ponów polecenie; blokada: " + this.lockPath + ".");
      await new Promise<void>((resolve) => this.#clock.setTimeout(resolve, RETRY_MS));
    }
  }

  /** Zakłada blokadę dowiązaniem gotowego pliku, więc plik blokady nigdy nie jest niepełny. */
  #tryLock(): boolean {
    const draft = this.lockPath + "." + process.pid + ".draft";
    writeFileSync(draft, JSON.stringify({ pid: process.pid, at: this.#clock.now() }), { mode: 0o600 });
    try {
      linkSync(draft, this.lockPath);
      return true;
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw failure;
    } finally {
      rmSync(draft, { force: true });
    }
  }

  #isStale(text: string): boolean {
    try {
      const holder = JSON.parse(text) as { pid?: unknown; at?: unknown };
      if (typeof holder.pid !== "number" || typeof holder.at !== "number") return true;
      return !processAlive(holder.pid) || this.#clock.now() - holder.at > this.settings.lockStaleMs;
    } catch {
      return true;
    }
  }

  /** Usuwa blokadę porzuconą; blokada założona w międzyczasie przez inny proces wraca na miejsce. */
  #breakStale(): void {
    const seen = readText(this.lockPath);
    if (seen === null || !this.#isStale(seen)) return;
    const aside = this.lockPath + "." + process.pid + ".stale";
    try {
      renameSync(this.lockPath, aside);
    } catch {
      return;
    }
    if (readText(aside) !== seen) {
      try {
        linkSync(aside, this.lockPath);
      } catch {
        /* Miejsce blokady zajął już kolejny proces. */
      }
    }
    rmSync(aside, { force: true });
  }
}

export { AREA, STATE_FILE, LOCK_FILE, RELEASED_DIRECTORY, SETTINGS_PREFIX, DEFAULT_SETTINGS, readStoreSettings, QueueStore };
export type { StoreSettings };
