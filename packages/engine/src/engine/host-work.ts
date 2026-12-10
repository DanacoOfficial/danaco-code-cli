// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/host-work.ts
// Responsibility:   moduł uruchamia w tle narzędzia Code CLI spoza rdzenia natywnego, takie jak serwery MCP, skille, pluginy, subagenci, zespół i workflow. Wywołanie wraca natychmiast z identyfikatorem `host-N`, a wynik, timer i stan przychodzą tym samym kanałem doręczeń co wyniki narzędzi natywnych.
// Dependencies:     moduł korzysta z node:fs i node:path oraz z funkcji i typów rdzenia narzędzi natywnych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shapeResult, statusText, timerText } from "../tools/native/core/index.ts";
import type { CoreSettings, DeliveryEvent, ResultEvent } from "../tools/native/core/index.ts";

/** To wynik pracy w tle przed nadaniem kształtu zdarzenia doręczenia. */
interface HostOutcome {
  text: string;
  isError: boolean;
  data?: unknown;
  view?: unknown;
}

/** To funkcja wykonująca pracę w tle sterowana sygnałem przerwania i zwracająca jej wynik. */
type HostRun = (signal: AbortSignal) => Promise<HostOutcome>;

/** To zależności wykonawcy prac w tle: katalog sesji, ustawienia, kanał doręczeń oraz źródło czasu. */
interface HostWorksOptions {
  /** Katalog sesji; zmienia go hook pierwszej wiadomości. */
  directory(): string;
  settings(): Pick<CoreSettings, "resultLimit" | "timerThresholdMs" | "timerIntervalMs">;
  deliver(event: DeliveryEvent): void;
  now(): number;
}

/** To wykonawca prac w tle: przyjmowanie prac, liczba prac w toku oraz zamknięcie wykonawcy. */
interface HostWorks {
  /** Przyjmuje pracę i wraca natychmiast z jej identyfikatorem; `id` nadaje się wyłącznie pracom śledzącym (na przykład `sub-N`). */
  submit(tool: string, run: HostRun, id?: string): string;
  active(): number;
  /** Prace w toku: identyfikator, narzędzie i czas startu. */
  list(): Array<{ id: string; tool: string; startedAt: number }>;
  /** Przerywa pracę w toku; wynik przychodzi zdarzeniem ze stanem `stopped`. `false`, gdy pracy nie ma w toku. */
  stop(id: string): boolean;
  close(): void;
}

/** To stan pojedynczej pracy w tle będącej w toku. */
interface Running {
  id: string;
  tool: string;
  startedAt: number;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** To nazwa podkatalogu sesji przechowującego pełne wyniki prac w tle. */
const RESULTS_DIRECTORY = "host-results";
/** To przedrostek identyfikatora pracy w tle nadawanego automatycznie. */
const PREFIX = "host-";

/** To parametry trybu pierwszoplanowego narzędzi przebudowy: niewidoczne dla modelu, zawsze z wartością pracy w tle. */
const FIXED_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  Agent: { run_in_background: true },
  Workflow: { background: true },
};

/** Dokłada do wejścia narzędzia parametry o wartości stałej wymuszające pracę w tle. */
function fixedInput(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  const fixed = FIXED_INPUT[tool];
  return fixed === undefined ? input : { ...input, ...fixed };
}

/** To definicja dla modelu bez parametrów o wartości stałej. */
function withoutFixed<T extends { name: string; input_schema: Record<string, unknown> }>(tool: T): T {
  const fixed = FIXED_INPUT[tool.name];
  const properties = tool.input_schema["properties"];
  if (fixed === undefined || typeof properties !== "object" || properties === null) return tool;
  const kept = Object.fromEntries(Object.entries(properties).filter(([name]) => !Object.hasOwn(fixed, name)));
  return { ...tool, input_schema: { ...tool.input_schema, properties: kept } };
}

/** Buduje komunikat błędu wewnętrznego dla nieoczekiwanego wyjątku pracy w tle. */
function failureText(failure: unknown): string {
  return "ERR internal: " + (failure instanceof Error ? failure.message : String(failure));
}

/**
 * Tworzy wykonawcę prac w tle. Każda przyjęta praca otrzymuje identyfikator i zwraca potwierdzenie
 * natychmiast, a jej wynik, zdarzenia stanu oraz zdarzenia timera są przekazywane kanałem doręczeń.
 *
 * @param options Zależności wykonawcy: katalog sesji, ustawienia, kanał doręczeń oraz źródło czasu.
 * @returns Wykonawca prac w tle z metodami przyjmowania prac, odczytu liczby prac i zamknięcia.
 */
function createHostWorks(options: HostWorksOptions): HostWorks {
  const running = new Map<string, Running>();
  let counter = 0;
  const save = (id: string, text: string): string => {
    const directory = join(options.directory(), RESULTS_DIRECTORY);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, id + ".txt");
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  };
  const resultEvent = (work: Running, outcome: HostOutcome, stopped: boolean): ResultEvent => {
    const path = save(work.id, outcome.text);
    const shaped = shapeResult(outcome.text, options.settings().resultLimit, path);
    const state = stopped ? "stopped" : outcome.isError ? "error" : "done";
    const event: ResultEvent = { type: "result", id: work.id, tool: work.tool, command: null, at: options.now(), text: shaped.text, state, isError: state !== "done", chars: shaped.chars, omitted: shaped.omitted, resultPath: path, durationMs: options.now() - work.startedAt };
    if (outcome.data !== undefined) event.data = outcome.data;
    if (outcome.view !== undefined) event.view = outcome.view;
    return event;
  };
  const elapsed = (work: Running): number => options.now() - work.startedAt;
  const status = (work: Running): void => {
    if (!running.has(work.id)) return;
    const base = { type: "status" as const, id: work.id, tool: work.tool, command: null, at: options.now(), state: "running" as const, elapsedMs: elapsed(work), note: "" };
    options.deliver({ ...base, text: statusText(base) });
    work.timer = setTimeout(() => status(work), options.settings().timerIntervalMs).unref();
  };
  const threshold = (work: Running): void => {
    if (!running.has(work.id)) return;
    const base = { type: "timer" as const, id: work.id, tool: work.tool, command: null, at: options.now(), elapsedMs: elapsed(work), intervalMs: options.settings().timerIntervalMs };
    options.deliver({ ...base, text: timerText(base) });
    work.timer = setTimeout(() => status(work), base.intervalMs).unref();
  };
  const finish = (work: Running, outcome: HostOutcome): void => {
    if (!running.delete(work.id)) return;
    clearTimeout(work.timer);
    options.deliver(resultEvent(work, outcome, work.controller.signal.aborted));
  };
  return {
    submit(tool, run, id) {
      const work: Running = { id: id ?? PREFIX + String(++counter), tool, startedAt: options.now(), controller: new AbortController(), timer: undefined };
      running.set(work.id, work);
      work.timer = setTimeout(() => threshold(work), options.settings().timerThresholdMs).unref();
      void Promise.resolve()
        .then(() => run(work.controller.signal))
        .then(
          (outcome) => finish(work, outcome),
          (failure: unknown) => finish(work, { text: failureText(failure), isError: true }),
        );
      return work.id;
    },
    active: () => running.size,
    list: () => [...running.values()].map((work) => ({ id: work.id, tool: work.tool, startedAt: work.startedAt })),
    stop(id) {
      const work = running.get(id);
      if (work === undefined) return false;
      work.controller.abort();
      // Praca, która nie reaguje na sygnał, kończy się w kanale od razu; jej późniejszy wynik jest pomijany.
      finish(work, { text: "Stopped by TaskStop.", isError: true });
      return true;
    },
    close() {
      for (const work of running.values()) {
        clearTimeout(work.timer);
        work.controller.abort();
      }
      running.clear();
    },
  };
}

export { FIXED_INPUT, createHostWorks, fixedInput, withoutFixed };
export type { HostOutcome, HostRun, HostWorks, HostWorksOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
