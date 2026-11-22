// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/pool (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł utrzymuje pulę serwerów języka między wywołaniami, z jednym procesem na
//   parę złożoną z serwera i korzenia projektu. Pula uruchamia i inicjalizuje serwery na żądanie,
//   dzieli jedno uruchomienie między równoległe wywołania, zamyka serwery bezczynne i przekraczające
//   limit Operatora oraz zapamiętuje nieudane uruchomienia na czas przerwy przed ponowną próbą.
// Zależności: funkcja ścieżek środowiska wykonawczego, typ błędu narzędzia oraz typy zegara i procesów
//   usługowych z sektora rdzenia, klient serwera z modułu client oraz typy transportu z modułu protocol.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename } from "node:path";
import { ToolError } from "../core/index.ts";
import type { Clock, ServiceProcesses } from "../core/index.ts";
import { LspClient } from "./client.ts";
import type { Launcher, Transport } from "./protocol.ts";

interface PoolEntry {
  key: string;
  server: string;
  root: string;
  client: LspClient;
  ready: Promise<LspClient>;
  initialized: boolean;
  startedAt: number;
  lastUsed: number;
  requests: number;
  cancelIdle: () => void;
}

/**
 * Stan jednego serwera języka w puli. Pola opisują nazwę serwera, korzeń projektu, identyfikator
 * procesu, gotowość po inicjalizacji, liczbę obsłużonych żądań oraz czas bezczynności w milisekundach.
 */
interface ServerStatus {
  server: string;
  root: string;
  pid: number;
  ready: boolean;
  requests: number;
  idleMs: number;
}

/** Żądanie udostępnienia serwera języka: polecenie serwera, korzeń projektu, środowisko oraz limity i opcje uruchomienia. */
interface AcquireRequest {
  argv: readonly string[];
  root: string;
  env: Record<string, string>;
  /** Procesy usługowe rdzenia z kontekstu wywołania; serwer żyje dłużej niż zadanie, które go uruchomiło. */
  processes: ServiceProcesses;
  idleMs: number;
  maxServers: number;
  initializeMs: number;
  initOptions?: unknown;
  /** Czas bez ponownych prób po nieudanym uruchomieniu. Domyślnie 0. */
  retryMs?: number;
}

/** Pula serwerów języka utrzymywana między wywołaniami: jeden proces na parę (serwer, korzeń projektu). */
class ServerPool {
  readonly #launcher: Launcher;
  readonly #clock: Clock;
  readonly #entries = new Map<string, PoolEntry>();
  readonly #failures = new Map<string, { until: number; message: string }>();

  /**
   * Tworzy pulę serwerów języka.
   *
   * @param launcher Funkcja uruchamiająca proces serwera języka i zwracająca jego kanał transportowy.
   * @param clock Zegar sesji wyznaczający znaczniki czasu bezczynności i okresy przerwy przed ponowną próbą.
   */
  constructor(launcher: Launcher, clock: Clock) {
    this.#launcher = launcher;
    this.#clock = clock;
  }

  /** Zwraca działający serwer albo uruchamia nowy; równoległe wywołania dzielą jedno uruchomienie. */
  acquire(request: AcquireRequest): Promise<LspClient> {
    const key = (request.argv[0] ?? "") + "\n" + request.root;
    const known = this.#entries.get(key);
    if (known !== undefined && !known.client.closed) {
      this.#touch(known, request.idleMs);
      return known.ready;
    }
    const failure = this.#failures.get(key);
    if (failure !== undefined && failure.until > this.#clock.monotonicNow()) return Promise.reject(new ToolError("lsp_unavailable", failure.message));
    this.#evict(request.maxServers - 1);
    const server = basename(request.argv[0] ?? "");
    const transport = this.#launch(request, key);
    if (transport instanceof ToolError) return Promise.reject(transport);
    const client = new LspClient(transport, this.#clock, server);
    const now = this.#clock.monotonicNow();
    const entry: PoolEntry = { key, server, root: request.root, client, ready: Promise.resolve(client), initialized: false, startedAt: now, lastUsed: now, requests: 0, cancelIdle: () => undefined };
    transport.onExit(() => this.#forget(entry));
    entry.ready = client.initialize(request.root, request.initializeMs, request.initOptions).then(
      () => {
        entry.initialized = true;
        return client;
      },
      (error: unknown) => {
        this.#drop(entry);
        this.#failures.set(key, { until: this.#clock.monotonicNow() + (request.retryMs ?? 0), message: error instanceof Error ? error.message : String(error) });
        throw error;
      },
    );
    entry.ready.catch(() => undefined);
    this.#entries.set(key, entry);
    this.#touch(entry, request.idleMs);
    return entry.ready;
  }

  /** Uruchamia proces serwera; odmowa rdzenia (limit procesów, błąd uruchomienia) staje się błędem `lsp_unavailable` z okresem bez ponownych prób. */
  #launch(request: AcquireRequest, key: string): Transport | ToolError {
    try {
      return this.#launcher(request.argv, request.root, request.env, { processes: request.processes, idleMs: request.idleMs + request.initializeMs });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#failures.set(key, { until: this.#clock.monotonicNow() + (request.retryMs ?? 0), message });
      return new ToolError("lsp_unavailable", message);
    }
  }

  #touch(entry: PoolEntry, idleMs: number): void {
    entry.cancelIdle();
    entry.lastUsed = this.#clock.monotonicNow();
    entry.requests += 1;
    entry.cancelIdle = this.#clock.setTimeout(() => this.#drop(entry), idleMs);
  }

  #forget(entry: PoolEntry): void {
    entry.cancelIdle();
    if (this.#entries.get(entry.key) === entry) this.#entries.delete(entry.key);
  }

  #drop(entry: PoolEntry): void {
    this.#forget(entry);
    entry.client.close();
  }

  /** Zamyka najdawniej używane serwery ponad limit Operatora. */
  #evict(keep: number): void {
    const ordered = [...this.#entries.values()].sort((left, right) => left.lastUsed - right.lastUsed);
    while (ordered.length > Math.max(0, keep)) {
      const oldest = ordered.shift();
      if (oldest !== undefined) this.#drop(oldest);
    }
  }

  /** Zwraca stan wszystkich serwerów utrzymywanych w puli. */
  list(): ServerStatus[] {
    const now = this.#clock.monotonicNow();
    return [...this.#entries.values()].map((entry) => ({ server: entry.server, root: entry.root, pid: entry.client.pid, ready: entry.initialized, requests: entry.requests, idleMs: now - entry.lastUsed }));
  }

  /** Zamyka serwery; z nazwą serwera albo korzeniem zamyka wyłącznie pasujące. Zwraca liczbę zamkniętych. */
  stop(filter?: string): number {
    const matching = [...this.#entries.values()].filter((entry) => filter === undefined || entry.server === filter || entry.root === filter);
    for (const entry of matching) this.#drop(entry);
    if (filter === undefined) this.#failures.clear();
    return matching.length;
  }
}

export { ServerPool };
export type { ServerStatus, AcquireRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
