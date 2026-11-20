// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia Code CLI spoza rdzenia natywnego (serwery MCP, skille, pluginy, subagenci, zespół, workflow) wykonywane w tle:
// wywołanie wraca od razu z identyfikatorem `host-N`, a wynik, timer i stan przychodzą tym samym kanałem doręczeń co wyniki narzędzi natywnych.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shapeResult, statusText, timerText } from "../tools/native/core/index.ts";
import type { CoreSettings, DeliveryEvent, ResultEvent } from "../tools/native/core/index.ts";

/** Wynik pracy w tle przed nadaniem kształtu zdarzenia doręczenia. */
interface HostOutcome {
  text: string;
  isError: boolean;
  data?: unknown;
  view?: unknown;
}

type HostRun = (signal: AbortSignal) => Promise<HostOutcome>;

interface HostWorksOptions {
  /** Katalog sesji; zmienia go hook pierwszej wiadomości. */
  directory(): string;
  settings(): Pick<CoreSettings, "resultLimit" | "timerThresholdMs" | "timerIntervalMs">;
  deliver(event: DeliveryEvent): void;
  now(): number;
}

interface HostWorks {
  /** Przyjmuje pracę i wraca natychmiast z jej identyfikatorem; `id` nadaje się wyłącznie pracom śledzącym (np. `sub-N`). */
  submit(tool: string, run: HostRun, id?: string): string;
  active(): number;
  close(): void;
}

interface Running {
  id: string;
  tool: string;
  startedAt: number;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const RESULTS_DIRECTORY = "host-results";
const PREFIX = "host-";

/** Parametry trybu pierwszoplanowego narzędzi przebudowy: niewidoczne dla modelu, zawsze z wartością pracy w tle. */
const FIXED_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  Agent: { run_in_background: true },
  Workflow: { background: true },
};

function fixedInput(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  const fixed = FIXED_INPUT[tool];
  return fixed === undefined ? input : { ...input, ...fixed };
}

/** Definicja dla modelu bez parametrów o wartości stałej. */
function withoutFixed<T extends { name: string; input_schema: Record<string, unknown> }>(tool: T): T {
  const fixed = FIXED_INPUT[tool.name];
  const properties = tool.input_schema["properties"];
  if (fixed === undefined || typeof properties !== "object" || properties === null) return tool;
  const kept = Object.fromEntries(Object.entries(properties).filter(([name]) => !Object.hasOwn(fixed, name)));
  return { ...tool, input_schema: { ...tool.input_schema, properties: kept } };
}

function failureText(failure: unknown): string {
  return "ERR internal: " + (failure instanceof Error ? failure.message : String(failure));
}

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
