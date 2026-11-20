// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readdirSync, rmSync } from "node:fs";
import type { Clock } from "./clock.ts";
import { ToolError } from "./contract.ts";
import type { DeferredControl, DeferredRecord, DeferredRequest, DeliveryMode, SignalRequest } from "./contract.ts";
import type { Receipt } from "./delivery.ts";
import type { Initiator } from "./service.ts";
import type { SessionStore } from "./session.ts";

const DEFERRED_DIRECTORY = "deferred";
const DEFERRED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RECORD_FILE = /^(.+)\.json$/;
const DELIVERY_MODES: readonly DeliveryMode[] = ["all", "error", "none"];
/** Najdłuższe pojedyncze odliczanie zegara systemowego; dłuższe terminy są odliczane etapami. */
const MAX_TIMEOUT_MS = 2_147_483_647;

interface DeferredHost {
  store: SessionStore;
  clock: Clock;
  limits(): { max: number; minIntervalMs: number };
  audit(event: Record<string, unknown>): void;
  /** Sprawdza wywołanie bez jego przyjęcia; naruszenie zgłasza wyjątkiem. */
  check(tool: string, input: Record<string, unknown>): void;
  submit(tool: string, input: Record<string, unknown>, delivery: DeliveryMode): Receipt;
  /** Zgłasza uruchomienie sygnału okresowego odbiorcom Code CLI. */
  signal(name: string): void;
}

const SIGNAL_SETTER = "code-cli";

function hostAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function recordFile(name: string): string {
  return DEFERRED_DIRECTORY + "/" + name + ".json";
}

function wholeNumber(value: unknown, minimum: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

/** Zadania odroczone i okresowe sesji; uruchomienie jest wywołaniem narzędzia w tle bez roli Operatora. */
class DeferredManager {
  readonly #host: DeferredHost;
  readonly #timers = new Map<string, () => void>();

  constructor(host: DeferredHost) {
    this.#host = host;
    host.store.area(DEFERRED_DIRECTORY);
  }

  set(request: DeferredRequest, by: Initiator): DeferredRecord {
    this.#validate(request);
    const record: DeferredRecord = {
      name: request.name,
      tool: request.tool,
      input: request.input,
      dueAt: this.#host.clock.now() + request.delayMs,
      everyMs: request.everyMs ?? null,
      runsLeft: request.runs ?? null,
      delivery: request.delivery ?? "all",
      host: process.pid,
      setBy: by.tool,
      work: by.work,
      fired: 0,
      lastWork: null,
      lastError: null,
    };
    this.#save(record);
    this.#arm(record);
    this.#host.audit({ event: "deferred_set", deferred: record.name, target: record.tool, due_ms: request.delayMs, every_ms: record.everyMs, tool: by.tool, work: by.work });
    return { ...record };
  }

  /** Sygnał okresowy Code CLI; narzędzia nie ustawiają go, nie zastępują i nie anulują. */
  signal(request: SignalRequest): DeferredRecord {
    this.#validate({ ...request, tool: "", input: {} }, true);
    const record: DeferredRecord = {
      name: request.name,
      tool: "",
      input: {},
      dueAt: this.#host.clock.now() + request.delayMs,
      everyMs: request.everyMs,
      runsLeft: null,
      delivery: "none",
      host: process.pid,
      setBy: SIGNAL_SETTER,
      work: "",
      fired: 0,
      lastWork: null,
      lastError: null,
      signal: true,
    };
    this.#save(record);
    this.#arm(record);
    this.#host.audit({ event: "deferred_set", deferred: record.name, target: "signal", due_ms: request.delayMs, every_ms: record.everyMs, tool: SIGNAL_SETTER });
    return { ...record };
  }

  cancel(name: string): boolean {
    if (!DEFERRED_NAME.test(name) || this.get(name) === undefined) return false;
    this.#drop(name);
    this.#host.audit({ event: "deferred_cancel", deferred: name });
    return true;
  }

  get(name: string): DeferredRecord | undefined {
    if (!DEFERRED_NAME.test(name)) return undefined;
    return this.#load(name);
  }

  list(): DeferredRecord[] {
    const names = readdirSync(this.#host.store.path(DEFERRED_DIRECTORY)).flatMap((file) => RECORD_FILE.exec(file)?.[1] ?? []);
    return names.sort().flatMap((name) => this.#load(name) ?? []);
  }

  /** Przejmuje zadania gospodarza, który już nie istnieje; zaległe uruchamia w najbliższym obiegu zegara. */
  recover(): DeferredRecord[] {
    const adopted: DeferredRecord[] = [];
    for (const record of this.list()) {
      if (record.host === process.pid || hostAlive(record.host)) continue;
      record.host = process.pid;
      this.#save(record);
      this.#arm(record);
      adopted.push({ ...record });
    }
    return adopted;
  }

  /** Zatrzymuje odliczania tego gospodarza; rekordy zostają w katalogu sesji do przejęcia po wznowieniu. */
  close(): void {
    for (const cancel of this.#timers.values()) cancel();
    this.#timers.clear();
  }

  view(by: Initiator): DeferredControl {
    return {
      set: (request) => {
        if (this.get(request.name)?.signal === true) throw new ToolError("invalid_argument", "name: nazwa zajęta przez sygnał okresowy Code CLI");
        return this.set(request, by);
      },
      cancel: (name) => this.get(name)?.signal !== true && this.cancel(name),
      get: (name) => this.get(name),
      list: () => this.list(),
    };
  }

  #validate(request: DeferredRequest, signal = false): void {
    const limits = this.#host.limits();
    const problems: string[] = [];
    if (!DEFERRED_NAME.test(request.name)) problems.push("name: niepoprawna nazwa zadania odroczonego");
    if (!wholeNumber(request.delayMs, 0)) problems.push("delayMs: wymagana liczba całkowita nieujemna");
    if (request.everyMs !== undefined && !wholeNumber(request.everyMs, limits.minIntervalMs)) problems.push("everyMs: najmniej " + limits.minIntervalMs);
    if (request.runs !== undefined && !wholeNumber(request.runs, 1)) problems.push("runs: najmniej 1");
    if (request.delivery !== undefined && !DELIVERY_MODES.includes(request.delivery)) problems.push("delivery: dozwolone: " + DELIVERY_MODES.join(", "));
    if (problems.length > 0) throw new ToolError("invalid_argument", problems.join("; "));
    if (!signal) this.#host.check(request.tool, request.input);
    if (this.#load(request.name) === undefined && this.list().length >= limits.max) throw new ToolError("deferred_limit", "Osiągnięto limit zadań odroczonych (" + limits.max + ").");
  }

  #arm(record: DeferredRecord): void {
    this.#timers.get(record.name)?.();
    const delay = Math.min(Math.max(0, record.dueAt - this.#host.clock.now()), MAX_TIMEOUT_MS);
    this.#timers.set(record.name, this.#host.clock.setTimeout(() => this.#onTimer(record.name), delay, { unref: true }));
  }

  #onTimer(name: string): void {
    this.#timers.delete(name);
    const record = this.#load(name);
    if (record === undefined || record.host !== process.pid) return;
    if (this.#host.clock.now() < record.dueAt) {
      this.#arm(record);
      return;
    }
    this.#fire(record);
  }

  #fire(record: DeferredRecord): void {
    if (record.signal === true) {
      record.fired += 1;
      record.dueAt = this.#host.clock.now() + (record.everyMs ?? 0);
      this.#save(record);
      this.#arm(record);
      this.#host.audit({ event: "deferred_fire", deferred: record.name, target: "signal" });
      this.#host.signal(record.name);
      return;
    }
    const receipt = this.#host.submit(record.tool, record.input, record.delivery);
    record.fired += 1;
    record.lastWork = receipt.id;
    record.lastError = receipt.accepted ? null : receipt.text;
    if (record.runsLeft !== null) record.runsLeft -= 1;
    this.#host.audit({ event: "deferred_fire", deferred: record.name, target: record.tool, work: receipt.id, accepted: receipt.accepted });
    if (record.everyMs === null || record.runsLeft === 0) {
      this.#drop(record.name);
      return;
    }
    record.dueAt = this.#host.clock.now() + record.everyMs;
    this.#save(record);
    this.#arm(record);
  }

  #drop(name: string): void {
    this.#timers.get(name)?.();
    this.#timers.delete(name);
    rmSync(this.#host.store.path(recordFile(name)), { force: true });
  }

  #save(record: DeferredRecord): void {
    this.#host.store.write(recordFile(record.name), JSON.stringify(record));
  }

  #load(name: string): DeferredRecord | undefined {
    try {
      const text = this.#host.store.read(recordFile(name));
      return text === null ? undefined : (JSON.parse(text) as DeferredRecord);
    } catch {
      return undefined;
    }
  }
}

export { DEFERRED_DIRECTORY, DeferredManager };
export type { DeferredHost };
