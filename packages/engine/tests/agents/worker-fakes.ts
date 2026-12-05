// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/worker-fakes.ts
// Responsibility:   Wspólne pomoce testów uchwytu procesu roboczego: zegar sterowany ręcznie oraz udawane porty terminala, rendezvous, procesu, magazynu stanu i przygotowania uruchomienia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { readJobConfig } from "@danaco-code-cli/engine/agents/keys.ts";
import type { Dispatch } from "@danaco-code-cli/engine/agents/daemon-protocol.ts";
import type { JobState } from "@danaco-code-cli/engine/agents/job-state.ts";
import type { WorkerDeps } from "@danaco-code-cli/engine/agents/worker-handle.ts";
import type {
  ConnectRendezvous,
  LaunchPort,
  JobStore,
  ProcessPort,
  RendezvousCommand,
  RendezvousHandlers,
  SpawnTerminal,
  TerminalExit,
  TerminalPort,
} from "@danaco-code-cli/engine/agents/worker-ports.ts";

/**
 * Zegar testowy: czas płynie tylko po wywołaniu `advance`, a odliczania są wykonywane w kolejności.
 */
class ManualClock implements Clock {
  private time = 1_000_000;
  private timers: { at: number; run: () => void; live: boolean }[] = [];

  now(): number {
    return this.time;
  }

  monotonicNow(): number {
    return this.time;
  }

  setTimeout(callback: () => void, ms: number): () => void {
    const timer = { at: this.time + ms, run: callback, live: true };
    this.timers.push(timer);
    return () => {
      timer.live = false;
    };
  }

  /** Przesuwa czas o `ms` i wykonuje po kolei odliczania, które przypadły w tym czasie. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      const due = this.timers
        .filter((timer) => timer.live && timer.at <= target)
        .sort((left, right) => left.at - right.at)[0];
      if (!due) break;
      due.live = false;
      this.time = Math.max(this.time, due.at);
      due.run();
    }
    this.time = target;
  }
}

/**
 * Terminal testowy: zapisuje wejście i sygnały, a wyjście oraz zakończenie podaje się ręcznie.
 */
class FakeTerminal implements TerminalPort {
  readonly written: string[] = [];
  readonly signals: string[] = [];
  readonly resized: [number, number][] = [];
  private dataListeners: ((data: string) => void)[] = [];
  private exitListeners: ((exit: TerminalExit) => void)[] = [];

  constructor(readonly pid: number) {}

  write(data: string): void {
    this.written.push(data);
  }

  resize(cols: number, rows: number): void {
    this.resized.push([cols, rows]);
  }

  kill(signal: string): void {
    this.signals.push(signal);
  }

  dispose(): void {
    this.dataListeners = [];
    this.exitListeners = [];
  }

  onData(listener: (data: string) => void): { dispose(): void } {
    this.dataListeners.push(listener);
    return { dispose: () => undefined };
  }

  onExit(listener: (exit: TerminalExit) => void): { dispose(): void } {
    this.exitListeners.push(listener);
    return { dispose: () => undefined };
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }

  emitExit(exit: TerminalExit): void {
    for (const listener of this.exitListeners) listener(exit);
  }
}

/** Klient rendezvous testowy: zapamiętuje polecenia i pozwala wstrzyknąć komunikaty procesu roboczego. */
class FakeRendezvous {
  readonly sent: RendezvousCommand[] = [];
  handlers: RendezvousHandlers | undefined;
  connected = true;
  closed = false;

  readonly connect: ConnectRendezvous = (_sock, handlers) => {
    this.handlers = handlers;
    return {
      send: (command) => {
        if (!this.connected) return false;
        this.sent.push(command);
        return true;
      },
      close: () => {
        this.closed = true;
      },
    };
  };
}

/** Magazyn stanu testowy: stan zadania w pamięci i liczniki zapisów. */
class FakeStore implements JobStore {
  job: JobState | null = null;
  writes: JobState[] = [];
  causes = new Map<string, string>();
  details = new Map<string, string>();
  pins = new Set<string>();
  directories: string[] = [];

  async read(): Promise<JobState | null> {
    return this.job;
  }

  async readStrict(): Promise<JobState | null> {
    return this.job;
  }

  async write(_short: string, job: JobState): Promise<void> {
    this.writes.push(job);
    this.job = job;
  }

  async ensureDirectory(_short: string, mode: string): Promise<void> {
    this.directories.push(mode);
  }

  takeExitCause(short: string): string | undefined {
    const cause = this.causes.get(short);
    this.causes.delete(short);
    return cause;
  }

  takeExitDetail(short: string): string | undefined {
    return this.details.get(short);
  }

  clearExitCause(short: string): void {
    this.causes.delete(short);
  }

  async pinned(): Promise<ReadonlySet<string>> {
    return this.pins;
  }
}

/** Sondy procesu testowe: pid żyje, dopóki nie trafi do zbioru martwych. */
class FakeProcess implements ProcessPort {
  dead = new Set<number>();
  startTimes = new Map<number, string>();
  zombies = new Set<number>();
  signaled: string[] = [];

  probe(pid: number): "alive" | "gone" {
    return this.dead.has(pid) ? "gone" : "alive";
  }

  async startTime(pid: number): Promise<string | undefined> {
    return this.startTimes.get(pid);
  }

  startTimeNow(pid: number): string | undefined {
    return this.startTimes.get(pid);
  }

  signal(pid: number, signal: string): boolean {
    this.signaled.push("pid:" + pid + ":" + signal);
    return true;
  }

  signalGroup(pid: number, signal: string): boolean {
    this.signaled.push("group:" + pid + ":" + signal);
    return true;
  }

  async exitedUnreaped(pid: number): Promise<boolean> {
    return this.zombies.has(pid);
  }
}

/** Przygotowanie uruchomienia testowe: zwraca stałe ścieżki i środowisko. */
function fakeLaunch(overrides: Partial<LaunchPort> = {}): LaunchPort {
  return {
    paths: (short) => ({
      jobDirectory: "/jobs/" + short,
      rendezvousSock: "/socks/" + short + ".rv",
      ptySock: "/socks/" + short + ".pty",
    }),
    wrapper: () => undefined,
    refusal: () => undefined,
    command: () => ({ command: "danaco-code", prefixArgs: [] }),
    environment: async () => ({ MODE: "bg" }),
    findTranscript: async () => ({ hasMessages: false, path: "/t.jsonl" }),
    prepareSockets: async () => undefined,
    directoryExists: async () => true,
    directoryExistsNow: () => true,
    binaryExists: async () => true,
    lowMemory: () => false,
    secretNames: () => [],
    ...overrides,
  };
}

/** Zestaw testowy: zależności uchwytu razem z dostępem do udawanych portów. */
interface Harness {
  deps: WorkerDeps;
  clock: ManualClock;
  store: FakeStore;
  process: FakeProcess;
  rendezvous: FakeRendezvous;
  terminals: FakeTerminal[];
  spawned: { command: string; args: string[]; cwd: string }[];
  failNextSpawn: { error: Error | undefined };
  lines: string[];
}

function createHarness(launch: Partial<LaunchPort> = {}): Harness {
  const clock = new ManualClock();
  const store = new FakeStore();
  const process = new FakeProcess();
  const rendezvous = new FakeRendezvous();
  const terminals: FakeTerminal[] = [];
  const spawned: Harness["spawned"] = [];
  const failNextSpawn: Harness["failNextSpawn"] = { error: undefined };
  const lines: string[] = [];
  let nextPid = 4000;
  const spawnTerminal: SpawnTerminal = (command, args, options) => {
    if (failNextSpawn.error) {
      const error = failNextSpawn.error;
      failNextSpawn.error = undefined;
      throw error;
    }
    spawned.push({ command, args, cwd: options.cwd });
    const terminal = new FakeTerminal(nextPid++);
    terminals.push(terminal);
    return terminal;
  };
  let token = 0;
  const deps: WorkerDeps = {
    clock,
    config: readJobConfig({}),
    daemonVersion: "1.1.0",
    platform: "linux",
    store,
    process,
    launch: fakeLaunch(launch),
    randomToken: () => "token-" + token++,
    spawnTerminal,
    connectRendezvous: rendezvous.connect,
    log: (line) => lines.push(line),
  };
  return { deps, clock, store, process, rendezvous, terminals, spawned, failNextSpawn, lines };
}

/** Oddaje sterowanie pętli zdarzeń, żeby zakończyły się obietnice rozpoczęte przez uchwyt. */
async function settleMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Zlecenie testowe z podanymi nadpisaniami. */
function sampleDispatch(partial: Partial<Dispatch> = {}): Dispatch {
  return {
    proto: 1,
    short: "abcd1234",
    sessionId: "session-1",
    createdAt: 1_000_000,
    source: "fleet",
    cwd: "/work",
    launch: { mode: "prompt", args: ["--print", "hello"] },
    env: {},
    isolation: "none",
    respawnFlags: [],
    ...partial,
  };
}

export { ManualClock, FakeTerminal, FakeRendezvous, FakeStore, FakeProcess, createHarness };
export { fakeLaunch, settleMicrotasks, sampleDispatch };
export type { Harness };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
