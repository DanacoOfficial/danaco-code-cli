// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł puli serwerów języków. Odpowiada za jeden proces na parę (język, korzeń projektu),
// ponowny start po awarii, limit liczby procesów z wyjmowaniem najdawniej używanych, wygaszanie
// po bezczynności przez odliczanie w tle i zamknięcie wszystkiego.

import type { Clock } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { LspClient } from "./client.ts";
import { LspError } from "./protocol.ts";
import { findServer, whichIn } from "./servers.ts";
import type { WhichFunction } from "./servers.ts";
import type { LspSettings } from "./settings.ts";

// --- Opcje puli ---
/** Zdarzenie puli zapisywane do dziennika (np. start serwera). */
interface PoolEvent {
  event: string;
  language: string;
  server: string;
}

/** Fabryka klientów podmienialna w testach. */
type ClientFactory = (command: readonly string[], root: string) => LspClient;

/**
 * Opcje puli: zegar, przekazane środowisko (PATH wyszukiwania i zmienne procesów serwerów),
 * funkcja czytająca aktualne ustawienia, wyszukiwanie poleceń, fabryka klientów i odbiorca zdarzeń.
 */
interface PoolOptions {
  clock: Clock;
  env: EnvSource;
  settings: () => LspSettings;
  which?: WhichFunction;
  factory?: ClientFactory;
  onEvent?: (event: PoolEvent) => void;
}

// --- Pula ---
/**
 * Pula klientów LSP kluczowana parą (język, korzeń). Równoległe `acquire` tej samej pary dzielą
 * jedno uruchomienie; klienci wyjęci z puli są zamykani po zwolnieniu wpisu.
 */
class Pool {
  readonly #clock: Clock;
  readonly #settings: () => LspSettings;
  readonly #which: WhichFunction;
  readonly #factory: ClientFactory;
  readonly #onEvent: ((event: PoolEvent) => void) | undefined;
  readonly #clients = new Map<string, LspClient>();
  readonly #starting = new Map<string, Promise<LspClient>>();
  #reaperCancel: (() => void) | null = null;
  #stopped = false;

  constructor(options: PoolOptions) {
    this.#clock = options.clock;
    this.#settings = options.settings;
    this.#which = options.which ?? whichIn(options.env);
    this.#onEvent = options.onEvent;
    this.#factory = options.factory ?? ((command, root) => new LspClient(command, root, { clock: options.clock, env: options.env, settings: options.settings() }));
  }

  /** Klucz wpisu puli. */
  static key(language: string, root: string): string {
    return language + "\0" + root;
  }

  /**
   * Działający klient dla pary (język, korzeń); uruchamia serwer przy pierwszym użyciu albo po
   * awarii. Brak serwera dla języka → `LspError not_found`.
   */
  async acquire(language: string, root: string): Promise<LspClient> {
    const settings = this.#settings();
    const command = findServer(language, settings, this.#which);
    if (command === null) throw new LspError("No language server for " + language + " on this host.", "not_found");
    const key = Pool.key(language, root);
    const current = this.#clients.get(key);
    if (current !== undefined && current.alive) {
      current.lastUsed = this.#clock.monotonicNow();
      return current;
    }
    const inFlight = this.#starting.get(key);
    if (inFlight !== undefined) return inFlight;
    const starting = this.#start(key, language, root, command, current);
    this.#starting.set(key, starting);
    try {
      return await starting;
    } finally {
      this.#starting.delete(key);
    }
  }

  /** Uruchamia nowego klienta, zastępując martwego i wyjmując nadmiar ponad limit. */
  async #start(key: string, language: string, root: string, command: string[], dead: LspClient | undefined): Promise<LspClient> {
    const retired: LspClient[] = [];
    if (dead !== undefined) {
      this.#clients.delete(key);
      retired.push(dead);
    }
    retired.push(...this.#evictForCapacity());
    try {
      const fresh = this.#factory(command, root);
      await fresh.start();
      this.#clients.set(key, fresh);
      this.#onEvent?.({ event: "lsp_start", language, server: fresh.name });
      this.#ensureReaper();
      return fresh;
    } finally {
      for (const old of retired) await old.close();
    }
  }

  /** Wyjmuje z puli najdawniej używanych klientów ponad limit `MAX_SERVERS`. */
  #evictForCapacity(): LspClient[] {
    const evicted: LspClient[] = [];
    const limit = this.#settings().MAX_SERVERS;
    while (this.#clients.size >= limit) {
      let oldestKey: string | null = null;
      let oldest = Number.POSITIVE_INFINITY;
      for (const [key, client] of this.#clients)
        if (client.lastUsed < oldest) {
          oldest = client.lastUsed;
          oldestKey = key;
        }
      if (oldestKey === null) break;
      evicted.push(this.#clients.get(oldestKey)!);
      this.#clients.delete(oldestKey);
    }
    return evicted;
  }

  /** Zamyka klientów bezczynnych dłużej niż `IDLE_S` oraz martwych; zwraca liczbę zamkniętych. */
  async reap(now: number = this.#clock.monotonicNow()): Promise<number> {
    const idleMs = this.#settings().IDLE_S * 1000;
    const expired: LspClient[] = [];
    for (const [key, client] of [...this.#clients])
      if (!client.alive || now - client.lastUsed > idleMs) {
        this.#clients.delete(key);
        expired.push(client);
      }
    for (const client of expired) await client.close();
    return expired.length;
  }

  /** Uruchamia odliczanie wygaszania, jeśli nie działa. */
  #ensureReaper(): void {
    if (this.#reaperCancel !== null) return;
    this.#stopped = false;
    this.#schedule();
  }

  /** Planuje kolejne wygaszanie w odstępie `min(REAP_INTERVAL_S, max(0.05, IDLE_S / 4))`. */
  #schedule(): void {
    const settings = this.#settings();
    const interval = Math.min(settings.REAP_INTERVAL_S, Math.max(0.05, settings.IDLE_S / 4)) * 1000;
    this.#reaperCancel = this.#clock.setTimeout(() => {
      this.#reaperCancel = null;
      if (this.#stopped) return;
      void this.reap().finally(() => {
        if (!this.#stopped && this.#reaperCancel === null) this.#schedule();
      });
    }, interval, { unref: true });
  }

  /** Wykaz aktywnych wpisów: język, korzeń i nazwa serwera. */
  active(): [string, string, string][] {
    return [...this.#clients].map(([key, client]) => {
      const [language, root] = key.split("\0") as [string, string];
      return [language, root, client.name];
    });
  }

  /** Zamyka wszystkich klientów i zatrzymuje wygaszanie; wywołanie powtórne nic nie robi. */
  async shutdown(): Promise<void> {
    this.#stopped = true;
    if (this.#reaperCancel !== null) {
      this.#reaperCancel();
      this.#reaperCancel = null;
    }
    const clients = [...this.#clients.values()];
    this.#clients.clear();
    for (const client of clients) await client.close();
  }
}

export { Pool };
export type { PoolOptions, PoolEvent, ClientFactory };
