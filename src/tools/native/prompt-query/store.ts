// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/store (magazyn stanu kolejki).
// Odpowiedzialność: moduł przechowuje stan kolejki promptów w katalogu sesji: odczytuje ustawienia ze
//   zmiennych środowiskowych, zapisuje stan atomowo pod pieczęcią Operatora, udostępnia
//   blokadę między procesami oraz zapisuje pełną treść wydanych pozycji.
// Zależności: moduł rdzenia narzędzi (sesja, zegar, plik zapieczętowany) oraz moduł modelu kolejki.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { ToolError, sealedFile } from "../core/index.ts";
import type { Clock, EnvSource, SealedFile, SessionAccess } from "../core/index.ts";
import { emptyState, parseState } from "./model.ts";
import type { PromptItem, QueueLimits, QueueState } from "./model.ts";

/**
 * Obszar programu w katalogu sesji, wskazywany jako DANACO_SESSION/native/prompt-query.
 */
const AREA = "prompt-query";
/**
 * Nazwa pliku stanu kolejki.
 */
const STATE_FILE = "queue.json";
/**
 * Nazwa pliku blokady kolejki.
 */
const LOCK_FILE = "queue.lock";
/**
 * Nazwa katalogu z pełną treścią wydanych pozycji.
 */
const RELEASED_DIRECTORY = "released";
/**
 * Prefiks zmiennych środowiskowych z ustawieniami kolejki.
 */
const SETTINGS_PREFIX = "DANACO_TOOLS_PROMPT_QUERY_";
const RETRY_MS = 10;

/**
 * Ustawienia magazynu: limity kolejki oraz czasy oczekiwania i przeterminowania blokady w
 * milisekundach.
 */
interface StoreSettings extends QueueLimits {
  lockTimeoutMs: number;
  lockStaleMs: number;
}

/**
 * Domyślne ustawienia magazynu stosowane, gdy zmienna środowiskowa nie jest ustawiona albo ma
 * wartość błędną.
 */
const DEFAULT_SETTINGS: StoreSettings = { queueMax: 500, contentMax: 100_000, historyMax: 1000, lockTimeoutMs: 5000, lockStaleMs: 30_000 };

/**
 * Odczytuje dodatnią liczbę całkowitą ze zmiennej środowiskowej o podanej nazwie.
 *
 * @param env środowisko.
 * @param name nazwa ustawienia bez prefiksu.
 * @param fallback wartość domyślna.
 * @returns Wartość ustawienia albo wartość domyślna.
 */
function numberSetting(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[SETTINGS_PREFIX + name] ?? "").trim();
  const value = Number(raw);
  return raw !== "" && Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * Odczytuje ustawienia Operatora ze zmiennych DANACO_TOOLS_PROMPT_QUERY_<NAZWA>; wartość błędna
 * daje wartość domyślną.
 *
 * @param env środowisko.
 * @returns Ustawienia magazynu.
 */
function readStoreSettings(env: EnvSource): StoreSettings {
  return {
    queueMax: numberSetting(env, "QUEUE_MAX", DEFAULT_SETTINGS.queueMax),
    contentMax: numberSetting(env, "CONTENT_MAX", DEFAULT_SETTINGS.contentMax),
    historyMax: numberSetting(env, "HISTORY_MAX", DEFAULT_SETTINGS.historyMax),
    lockTimeoutMs: numberSetting(env, "LOCK_TIMEOUT_MS", DEFAULT_SETTINGS.lockTimeoutMs),
    lockStaleMs: numberSetting(env, "LOCK_STALE_MS", DEFAULT_SETTINGS.lockStaleMs),
  };
}

/**
 * Sprawdza, czy proces o podanym identyfikatorze istnieje.
 *
 * @param pid identyfikator procesu.
 * @returns Prawda, gdy proces istnieje.
 */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Odczytuje plik tekstowy, zwracając null przy błędzie odczytu.
 *
 * @param path ścieżka pliku.
 * @returns Treść pliku albo null.
 */
function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * Trwały stan kolejki w katalogu sesji: zapis atomowy pod pieczęcią stanu Operatora oraz blokada
 * między procesami.
 */
class QueueStore {
  readonly settings: StoreSettings;
  readonly statePath: string;
  readonly lockPath: string;
  readonly #session: SessionAccess;
  readonly #clock: Clock;
  readonly #sealed: SealedFile;

  /**
   * Tworzy magazyn i przygotowuje obszar programu w katalogu sesji.
   *
   * @param session dostęp do katalogu sesji.
   * @param clock zegar.
   * @param env środowisko z ustawieniami.
   */
  constructor(session: SessionAccess, clock: Clock, env: EnvSource) {
    this.#session = session;
    this.#clock = clock;
    this.settings = readStoreSettings(env);
    session.area(AREA);
    this.statePath = session.path(AREA, STATE_FILE);
    this.lockPath = session.path(AREA, LOCK_FILE);
    this.#sealed = sealedFile(session, AREA + "/" + STATE_FILE);
  }

  /**
   * Odczytuje bieżący stan po weryfikacji pieczęci; plik zmieniony poza uprawnionym kodem jest
   * zastępowany wersją zapieczętowaną.
   *
   * @returns Stan kolejki albo stan pusty, gdy plik nie istnieje.
   * @throws ToolError o kodzie state_corrupt, gdy plik stanu jest uszkodzony.
   */
  read(): QueueState {
    const text = this.#sealed.read();
    if (text === null) return emptyState();
    const state = parseState(text);
    if (state === null) throw new ToolError("state_corrupt", "Plik stanu kolejki jest uszkodzony: " + this.statePath + ".", "Napraw albo usuń plik; kolejka nie została zmieniona.");
    return state;
  }

  /**
   * Wykonuje zmianę stanu pod blokadą; wyjątek zgłoszony przez zmianę pozostawia plik bez zmian.
   *
   * @param change funkcja modyfikująca stan.
   * @returns Wynik funkcji zmiany.
   * @throws ToolError o kodzie queue_busy, gdy blokada nie zostanie uzyskana w czasie oczekiwania.
   */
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

  /**
   * Zapisuje pełną treść wydanej pozycji w katalogu sesji.
   *
   * @param item wydana pozycja.
   * @returns Bezwzględna ścieżka zapisanego pliku.
   */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
