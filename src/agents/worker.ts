// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł cyklu życia workera w tle. Odpowiada za stany i czasowniki workera (spawn, attach, stop,
// kill, respawn, logs, rm) oraz za epokę wykrywającą workery przestarzałe, przez port procesu.

import { DanacoError, err, ok } from "../shared/index.ts";
import { systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";

// --- Stany, polityka wyjścia i rekordy workera ---
/** Stan workera: powstawanie, praca, odłączenie, zatrzymywanie, zatrzymany lub ubity. */
type WorkerState = "spawning" | "running" | "detached" | "stopping" | "stopped" | "killed";

/** Polityka przy wyjściu rodzica: ubić workera albo odłączyć go, by żył dalej. */
type AtExit = "kill" | "detach";

/** Specyfikacja workera: identyfikator sesji w tle oraz polityka przy wyjściu rodzica. */
interface WorkerSpec {
  id: string;
  atExit: AtExit;
}

/** Status workera: identyfikator, stan, epoka, pid oraz znaczniki startu i zakończenia. */
interface WorkerStatus {
  id: string;
  state: WorkerState;
  epoch: number;
  atExit: AtExit;
  pid?: number;
  startedAt?: number;
  endedAt?: number;
}

/** Port procesu workera: faktyczne uruchomienie, podłączenie oraz sygnały zatrzymania i ubicia. */
interface WorkerProcessPort {
  spawn(spec: WorkerSpec, epoch: number): number;
  attach(id: string): void;
  signalStop(id: string): void;
  signalKill(id: string): void;
}

// --- Dozwolone przejścia stanów workera ---
/** Dla każdego stanu workera lista stanów docelowych; respawn wraca ze stanów końcowych. */
const WORKER_TRANSITIONS: Record<WorkerState, readonly WorkerState[]> = {
  spawning: ["running", "stopped", "killed"],
  running: ["detached", "stopping", "killed"],
  detached: ["running", "stopping", "killed"],
  stopping: ["stopped", "killed"],
  stopped: ["spawning"],
  killed: ["spawning"],
};

/** Zwraca, czy worker może przejść ze stanu from do stanu to. */
function canWorkerTransition(from: WorkerState, to: WorkerState): boolean {
  return WORKER_TRANSITIONS[from].includes(to);
}

/** Zwraca, czy worker w danym stanie żyje, czyli nie jest zatrzymany ani ubity. */
function isLive(state: WorkerState): boolean {
  const liveStates: WorkerState[] = ["spawning", "running", "detached", "stopping"];
  return liveStates.includes(state);
}

// --- Zależności i menedżer workerów ---
/** Zależności menedżera workerów: port procesu i opcjonalny zegar. */
interface WorkerDeps {
  port: WorkerProcessPort;
  clock?: Clock;
}

/** Menedżer cyklu życia workerów w tle; prowadzi rejestr statusów i realizuje czasowniki. */
class WorkerManager {
  private readonly workers: Map<string, WorkerStatus>;
  private readonly port: WorkerProcessPort;
  private readonly clock: Clock;
  /** Przyjmuje zależności; bez zegara używa zegara systemowego. */
  constructor(deps: WorkerDeps) {
    this.workers = new Map();
    this.port = deps.port;
    this.clock = deps.clock ?? systemClock;
  }
  /** Uruchamia nowego workera: powstaje w epoce 1, startuje proces i przechodzi w stan pracy. */
  spawn(spec: WorkerSpec): WorkerStatus {
    const pid = this.port.spawn(spec, 1);
    const status: WorkerStatus = {
      id: spec.id,
      state: "running",
      epoch: 1,
      atExit: spec.atExit,
      pid,
      startedAt: this.clock.now(),
    };
    this.workers.set(spec.id, status);
    return status;
  }
  /** Podłącza się do żywego workera; dla nieznanego lub zakończonego zwraca undefined. */
  attach(id: string): WorkerStatus | undefined {
    const status = this.workers.get(id);
    if (!status || !isLive(status.state)) return undefined;
    this.port.attach(id);
    return status;
  }
  /** Zatrzymuje workera łagodnie: żywy przechodzi w stan zatrzymywania i dostaje sygnał stop. */
  stop(id: string): WorkerStatus | undefined {
    const status = this.workers.get(id);
    if (!status || !canWorkerTransition(status.state, "stopping")) return undefined;
    const next: WorkerStatus = { ...status, state: "stopping" };
    this.workers.set(id, next);
    this.port.signalStop(id);
    return next;
  }
  /** Oznacza zatrzymywanego workera jako zatrzymanego ze znacznikiem zakończenia. */
  markStopped(id: string): WorkerStatus | undefined {
    const status = this.workers.get(id);
    if (!status || !canWorkerTransition(status.state, "stopped")) return undefined;
    const next: WorkerStatus = { ...status, state: "stopped", endedAt: this.clock.now() };
    this.workers.set(id, next);
    return next;
  }
  /** Ubija żywego workera natychmiast i wysyła sygnał kill ze znacznikiem zakończenia. */
  kill(id: string): WorkerStatus | undefined {
    const status = this.workers.get(id);
    if (!status || !isLive(status.state)) return undefined;
    const next: WorkerStatus = { ...status, state: "killed", endedAt: this.clock.now() };
    this.workers.set(id, next);
    this.port.signalKill(id);
    return next;
  }
  /** Uruchamia ponownie zatrzymanego lub ubitego workera, zwiększając epokę o jeden. */
  respawn(id: string): Result<WorkerStatus, DanacoError> {
    const status = this.workers.get(id);
    if (!status || !canWorkerTransition(status.state, "spawning")) {
      const message = "The worker cannot respawn from its state.";
      return err(new DanacoError("worker_cannot_respawn", message));
    }
    const epoch = status.epoch + 1;
    const pid = this.port.spawn({ id, atExit: status.atExit }, epoch);
    const next: WorkerStatus = {
      id,
      state: "running",
      epoch,
      atExit: status.atExit,
      pid,
      startedAt: this.clock.now(),
    };
    this.workers.set(id, next);
    return ok(next);
  }
  /** Zwraca status workera do odczytu logów albo undefined. */
  logs(id: string): WorkerStatus | undefined {
    return this.workers.get(id);
  }
  /** Usuwa rekord workera tylko wtedy, gdy nie żyje; żywego nie usuwa. */
  remove(id: string): boolean {
    const status = this.workers.get(id);
    if (!status || isLive(status.state)) return false;
    return this.workers.delete(id);
  }
  /** Zwraca status workera albo undefined. */
  get(id: string): WorkerStatus | undefined {
    return this.workers.get(id);
  }
  /** Zwraca statusy wszystkich workerów. */
  list(): WorkerStatus[] {
    return [...this.workers.values()];
  }
}

export { WorkerManager, canWorkerTransition, isLive, WORKER_TRANSITIONS };
export type { WorkerState, AtExit, WorkerSpec, WorkerStatus, WorkerProcessPort, WorkerDeps };
