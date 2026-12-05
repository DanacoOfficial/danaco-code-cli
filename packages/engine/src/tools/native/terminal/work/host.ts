// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/host.ts
// Responsibility:   moduł tworzy usługę hosta zadań podłączaną przez integratora, definiuje porty wykonawcy i sesji terminala oraz zapisuje wejścia wywołań umożliwiające ich ponowienie.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułów hub, records i settings programu zadań w tle oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { WORK_DIRECTORY, mask, systemClock } from "../../core/index.ts";
import type { Clock, CoreSettings, DeliveryChannel, EnvSource, Executor, OperatorLimits, Receipt } from "../../core/index.ts";
import { MonitorHub } from "./hub.ts";
import { CONTROL_TOOLS } from "./records.ts";
import { readWorkSettings } from "./settings.ts";
import type { WorkSettings } from "./settings.ts";

/** Nazwa usługi, pod którą integrator podłącza wynik `createWorkHost`. */
const WORK_SERVICE = "work";
/** To nazwa usługi programu terminala udostępniającej wykaz sesji terminala. */
const TERMINAL_SERVICE = "terminal";
/** Nazwa obszaru magazynu sesji, w którym program zapisuje dane terminala i zadań w tle. */
const PROGRAM_AREA = "terminal";
/** To nazwa podkatalogu zapisanych wejść wywołań zadań w tle. */
const INPUTS = "inputs";
const MONITOR = "monitor";

/** To zapisane wywołanie zadania: nazwa narzędzia oraz dane wejściowe umożliwiające jego ponowienie. */
interface RecordedCall {
  tool: string;
  input: Record<string, unknown>;
}

/** Wąski interfejs wykonawcy dla narzędzi Work i Monitor; podłącza go integrator. */
interface WorkHost {
  submit(tool: string, input: unknown): Receipt;
  recorded(id: string): RecordedCall | undefined;
  forget(ids: readonly string[]): void;
  limits(): CoreSettings;
  configure(limits: OperatorLimits): void;
  prioritize(id: string, priority: number): boolean;
  readonly paused: boolean;
  pause(): boolean;
  resume(): boolean;
  /** Zadania, których procesy wstrzymano sygnałem STOP. */
  readonly suspended: Set<string>;
  readonly monitors: MonitorHub;
}

/** To opis sesji terminala: nazwa, numer procesu, katalog roboczy i pozostałe dane sesji. */
interface TerminalSession {
  name: string;
  pid: number | null;
  cwd: string;
  busy: boolean;
  work_id: string | null;
}

/** To wykaz sesji terminala udostępniany przez program terminala. */
interface TerminalSessions {
  sessions(): TerminalSession[];
}

/** Zawężony interfejs wykonawcy zadań wymagany przez host zadań; metoda zapominania zadania jest opcjonalna. */
type ExecutorPort = Pick<Executor, "submit" | "configure" | "prioritize" | "works" | "work" | "settings" | "session"> & Partial<Pick<Executor, "forget">>;

/** To opcje utworzenia hosta zadań: wykonawca, kanał doręczeń, środowisko i pozostałe zależności. */
interface WorkHostOptions {
  executor: ExecutorPort;
  channel: DeliveryChannel;
  env: EnvSource;
  clock?: Clock;
}

/**
 * Wyznacza ścieżkę względną pliku z zapisanym wejściem wywołania zadania.
 *
 * @param id Identyfikator zadania w postaci work-N.
 * @returns Ścieżka względna w obszarze magazynu sesji.
 */
function inputFile(id: string): string {
  return PROGRAM_AREA + "/" + INPUTS + "/" + id + ".json";
}

/**
 * Składa usługę `work` nad wykonawcą rdzenia: zapamiętuje wejścia wywołań na potrzeby ponowienia,
 * udostępnia sterowanie Operatora i prowadzi centralę subskrypcji Monitor. Wywołania przyjęte
 * metodą `submit` tej usługi można ponowić; przyjęte z pominięciem usługi nie mają zapisanego wejścia.
 */
function createWorkHost(options: WorkHostOptions): WorkHost {
  const { executor } = options;
  const settings = readWorkSettings(options.env);
  const inputs = inputStore(executor, settings);
  const queue = queueSwitch(executor);
  return {
    monitors: monitorHub(options, settings),
    suspended: new Set<string>(),
    submit(tool, input) {
      const receipt = executor.submit(tool, input);
      if (receipt.accepted && receipt.id !== null && typeof input === "object" && input !== null) inputs.remember(receipt.id, { tool, input: { ...(input as Record<string, unknown>) } });
      return receipt;
    },
    recorded: inputs.recorded,
    forget: inputs.forget,
    limits: () => executor.settings,
    configure: (limits) => executor.configure(limits),
    prioritize: (id, priority) => executor.prioritize(id, priority),
    get paused() {
      return queue.paused();
    },
    pause: queue.pause,
    resume: queue.resume,
  };
}

/** To wejścia wywołań do ponowienia: w pamięci oraz (bez sekretów i wywołań sterujących) w katalogu sesji. */
function inputStore(executor: ExecutorPort, settings: WorkSettings): Pick<WorkHost, "recorded" | "forget"> & { remember(id: string, call: RecordedCall): void } {
  const calls = new Map<string, RecordedCall>();
  return {
    remember(id, call) {
      calls.set(id, call);
      for (const oldest of [...calls.keys()].slice(0, Math.max(0, calls.size - settings.inputsMax))) calls.delete(oldest);
      if (!settings.keepInput || CONTROL_TOOLS.has(call.tool)) return;
      const text = JSON.stringify(call);
      if (mask(text, executor.settings) === text) executor.session.write(inputFile(id), text);
    },
    recorded(id) {
      const known = calls.get(id);
      if (known !== undefined) return known;
      try {
        const text = executor.session.read(inputFile(id));
        return text === null ? undefined : (JSON.parse(text) as RecordedCall);
      } catch {
        return undefined;
      }
    },
    forget(ids) {
      for (const id of ids) {
        calls.delete(id);
        executor.forget?.(id);
      }
    },
  };
}

/** To wstrzymanie startu zadań z kolejki: limit równoległości zero z zapamiętaną wartością poprzednią. */
function queueSwitch(executor: ExecutorPort): { paused(): boolean; pause(): boolean; resume(): boolean } {
  let parallelBefore: number | null = null;
  return {
    paused: () => parallelBefore !== null,
    pause() {
      if (parallelBefore !== null) return false;
      parallelBefore = executor.settings.parallel;
      executor.configure({ parallel: 0 });
      return true;
    },
    resume() {
      if (parallelBefore === null) return false;
      const parallel = parallelBefore;
      parallelBefore = null;
      executor.configure({ parallel });
      return true;
    },
  };
}

function monitorHub(options: WorkHostOptions, settings: WorkSettings): MonitorHub {
  const { executor, channel } = options;
  const clock = options.clock ?? systemClock;
  const monitors: MonitorHub = new MonitorHub({
    works: () => executor.works(),
    work: (id) => executor.work(id),
    directory: executor.session.path(WORK_DIRECTORY),
    clock,
    settings,
    resultLimit: () => executor.settings.resultLimit,
    deliver: (event) => {
      try {
        channel.deliver(event);
      } catch {
        monitors.cancel(event.id);
      }
    },
    logPath: (subscription) => {
      const directory = join(executor.session.area(PROGRAM_AREA), MONITOR);
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      return join(directory, subscription + ".log");
    },
  });
  return monitors;
}

export { WORK_SERVICE, TERMINAL_SERVICE, PROGRAM_AREA, INPUTS, createWorkHost, inputFile };
export type { RecordedCall, WorkHost, TerminalSession, TerminalSessions, ExecutorPort, WorkHostOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
