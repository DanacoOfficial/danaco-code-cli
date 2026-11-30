// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: testing (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł dostarcza wyposażenie testowe narzędzi natywnych: kanał doręczeń działający
//   w pamięci, deterministyczny zegar sterowany ręcznie oraz funkcję składającą wykonawcę z rejestrem
//   podanych narzędzi i tymczasowym katalogiem sesji. Wyposażenie umożliwia obserwację doręczeń i
//   kontrolowany upływ czasu bez odwołań do zasobów trwałych.
// Zależności: moduły środowiska uruchomieniowego `node:fs`, `node:os` i `node:path`, kontrakt zegara,
//   definicja i kanał doręczeń z modułów kontraktu i doręczeń, wykonawca, rejestr narzędzi oraz
//   funkcja zwolnienia pieczęci.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clock } from "./clock.ts";
import type { ToolDefinition } from "./contract.ts";
import type { DeliveryChannel, DeliveryEvent, ResultEvent } from "./delivery.ts";
import { Executor } from "./executor.ts";
import type { ExecutorOptions } from "./executor.ts";
import { ToolRegistry } from "./registry.ts";
import { forgetSeal } from "./seal.ts";
import type { EnvSource } from "./settings.ts";

type Predicate = (event: DeliveryEvent) => boolean;

/** Kanał doręczeń w pamięci do testów; `next` i `result` służą wyłącznie testom. */
class MemoryChannel implements DeliveryChannel {
  readonly events: DeliveryEvent[] = [];
  readonly #waiters: Array<{ matches: Predicate; resolve: (event: DeliveryEvent) => void }> = [];

  deliver(event: DeliveryEvent): void {
    this.events.push(event);
    for (const waiter of this.#waiters.filter((item) => item.matches(event))) {
      this.#waiters.splice(this.#waiters.indexOf(waiter), 1);
      waiter.resolve(event);
    }
  }

  next(matches: Predicate): Promise<DeliveryEvent> {
    const present = this.events.find(matches);
    if (present !== undefined) return Promise.resolve(present);
    return new Promise((resolve) => this.#waiters.push({ matches, resolve }));
  }

  async result(id: string | null): Promise<ResultEvent> {
    return (await this.next((event) => event.type === "result" && event.id === id)) as ResultEvent;
  }

  of(type: DeliveryEvent["type"]): DeliveryEvent[] {
    return this.events.filter((event) => event.type === type);
  }
}

interface ScheduledTimer {
  at: number;
  callback: () => void;
}

/** Zegar ręczny: czas płynie wyłącznie przez `advance`, które uruchamia zaległe odliczania. */
class ManualClock implements Clock {
  #now: number;
  #timers: ScheduledTimer[] = [];

  constructor(start = 1_800_000_000_000) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  monotonicNow(): number {
    return this.#now;
  }

  setTimeout(callback: () => void, ms: number): () => void {
    const timer = { at: this.#now + ms, callback };
    this.#timers.push(timer);
    return () => {
      this.#timers = this.#timers.filter((item) => item !== timer);
    };
  }

  get pending(): number {
    return this.#timers.length;
  }

  advance(ms: number): void {
    const end = this.#now + ms;
    for (;;) {
      const due = this.#timers.filter((timer) => timer.at <= end).sort((left, right) => left.at - right.at)[0];
      if (due === undefined) break;
      this.#timers = this.#timers.filter((item) => item !== due);
      this.#now = due.at;
      due.callback();
    }
    this.#now = end;
  }
}

/** Zestaw testowy: wykonawca, kanał doręczeń w pamięci, rejestr narzędzi, katalog i zmienne sesji oraz funkcja sprzątająca. */
interface TestHarness {
  executor: Executor;
  channel: MemoryChannel;
  registry: ToolRegistry;
  sessionDir: string;
  env: EnvSource;
  /** Usuwa katalog tymczasowy sesji. */
  cleanup(): void;
}

/** Opcje składania zestawu testowego: nazwa programu, zmienne środowiskowe, zegar, usługi oraz nadpisania wykonawcy. */
interface HarnessOptions {
  program?: string;
  env?: EnvSource;
  clock?: Clock;
  services?: Record<string, unknown>;
  overrides?: Partial<ExecutorOptions>;
}

/** Tworzy tymczasowy katalog sesji w `$TMPDIR`. */
function temporarySession(prefix = "danaco-native-"): string {
  return mkdtempSync(join(process.env["TMPDIR"] ?? tmpdir(), prefix));
}

/** Składa wykonawcę z rejestrem podanych narzędzi, kanałem w pamięci i tymczasowym katalogiem sesji. */
function createHarness(tools: readonly ToolDefinition[], options: HarnessOptions = {}): TestHarness {
  const sessionDir = temporarySession();
  const registry = new ToolRegistry();
  registry.registerAll(options.program ?? "core", tools);
  const channel = new MemoryChannel();
  const env: EnvSource = { PATH: process.env["PATH"], HOME: process.env["HOME"], ...options.env, DANACO_SESSION: sessionDir };
  const settings: ExecutorOptions = { registry, env, cwd: sessionDir, channel, ...options.overrides };
  if (options.clock !== undefined) settings.clock = options.clock;
  if (options.services !== undefined) settings.services = options.services;
  const executor = new Executor(settings);
  const cleanup = (): void => {
    forgetSeal(executor.session.dir);
    rmSync(sessionDir, { recursive: true, force: true });
  };
  return { executor, channel, registry, sessionDir, env, cleanup };
}

export { MemoryChannel, ManualClock, temporarySession, createHarness };
export type { TestHarness, HarnessOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
