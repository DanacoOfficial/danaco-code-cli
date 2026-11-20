// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Skrzynka zdarzeń doręczenia narzędzi w tle: kolejność, łączenie w jedną wiadomość, limity i wybudzenie.

import type { DeliveryEvent } from "../tools/native/core/index.ts";

interface DeliveryItem {
  event: DeliveryEvent;
  text: string;
}

interface DeliveryLimits {
  batchEvents: number;
  batchChars: number;
  queueEvents: number;
  wakeDelayMs: number;
}

/** `notification` niesie zdarzenia narzędzi, `operator` wiadomości Operatora; `text` łączy obie części. */
interface DeliveryBatch {
  items: DeliveryItem[];
  notification: string;
  operator: string[];
  text: string;
  remaining: number;
}

interface DeliveryTimers {
  set(run: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

const NOTIFICATION_OPEN = "<task-notification>";
const NOTIFICATION_CLOSE = "</task-notification>";
const DEFAULT_LIMITS: DeliveryLimits = { batchEvents: 40, batchChars: 60_000, queueEvents: 400, wakeDelayMs: 200 };
const SYSTEM_TIMERS: DeliveryTimers = { set: (run, delayMs) => setTimeout(run, delayMs), clear: (handle) => clearTimeout(handle as never) };
/** Kolejność usuwania przy przepełnieniu kolejki; wiadomość Operatora nie jest usuwana. */
const DROP_ORDER: ReadonlyArray<ReadonlyArray<DeliveryEvent["type"]>> = [["status"], ["timer"], ["definition", "notice", "result"]];

function fullPath(event: DeliveryEvent): string {
  if (event.type === "result") return event.resultPath;
  if (event.type === "notice") return event.noticePath;
  if (event.type === "definition") return event.definitionPath;
  return event.type === "operator" || event.type === "assistant" ? event.messagePath : "";
}

function cut(item: DeliveryItem, limit: number): string {
  if (item.text.length <= limit || item.event.type === "operator") return item.text;
  const path = fullPath(item.event);
  const omitted = String(item.text.length - limit);
  return item.text.slice(0, limit) + "\n[pominięto " + omitted + " zn." + (path === "" ? "]" : "; pełna treść: " + path + "]");
}

function wraps(lines: string[]): string {
  return lines.length === 0 ? "" : [NOTIFICATION_OPEN, ...lines, NOTIFICATION_CLOSE].join("\n");
}

class DeliveryInbox {
  readonly #limits: DeliveryLimits;
  readonly #timers: DeliveryTimers;
  readonly #listeners = new Set<() => void>();
  #queue: DeliveryItem[] = [];
  #dropped = 0;
  #held = false;
  #armed: unknown;
  #arrivals: Array<() => void> = [];

  constructor(limits: Partial<DeliveryLimits> = {}, timers: DeliveryTimers = SYSTEM_TIMERS) {
    this.#limits = { ...DEFAULT_LIMITS, ...limits };
    this.#timers = timers;
  }

  get size(): number {
    return this.#queue.length;
  }

  get held(): boolean {
    return this.#held;
  }

  /** Zdarzenie `definition` wchodzi do rozmowy z najbliższą wiadomością, ale samo agenta nie wybudza. */
  get wakeful(): boolean {
    return !this.#held && this.#queue.some((item) => item.event.type !== "definition");
  }

  contains(match: (event: DeliveryEvent) => boolean): boolean {
    return this.#queue.some((item) => match(item.event));
  }

  /** Wstrzymanie odkłada wybudzenie do następnej wiadomości Operatora; zdarzenia pozostają w kolejce. */
  hold(): void {
    this.#held = true;
  }

  release(): void {
    this.#held = false;
    if (this.wakeful) this.#arm();
  }

  accept(item: DeliveryItem): void {
    if (item.event.type === "status") this.#queue = this.#queue.filter((queued) => queued.event.type !== "status" || queued.event.id !== item.event.id);
    this.#queue.push(item);
    this.#trim();
    for (const arrival of this.#arrivals.splice(0)) arrival();
    this.#arm();
  }

  take(): DeliveryBatch | undefined {
    if (this.#queue.length === 0 && this.#dropped === 0) return undefined;
    const items: DeliveryItem[] = [];
    let chars = 0;
    while (items.length < this.#limits.batchEvents) {
      const next = this.#queue[0];
      if (next === undefined || (items.length > 0 && chars + next.text.length > this.#limits.batchChars)) break;
      const taken = { event: next.event, text: cut(next, this.#limits.batchChars) };
      this.#queue.shift();
      items.push(taken);
      chars += taken.text.length;
    }
    return this.#compose(items);
  }

  /** Zwraca zdarzenia na początek kolejki, gdy wiadomość nie weszła do rozmowy. */
  restore(batch: DeliveryBatch): void {
    this.#queue.unshift(...batch.items);
  }

  /** Odbiorca jest wołany po `wakeDelayMs` od pierwszego zdarzenia, aby zdarzenia bliskie w czasie dały jedną turę. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    if (this.wakeful) this.#arm();
    return () => void this.#listeners.delete(listener);
  }

  /** Spełnia się przy następnym zdarzeniu, po `timeoutMs` albo po przerwaniu. */
  arrival(signal: AbortSignal, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        this.#timers.clear(handle);
        signal.removeEventListener("abort", finish);
        this.#arrivals = this.#arrivals.filter((entry) => entry !== finish);
        resolve();
      };
      const handle = this.#timers.set(finish, timeoutMs);
      signal.addEventListener("abort", finish, { once: true });
      this.#arrivals.push(finish);
    });
  }

  close(): void {
    this.#timers.clear(this.#armed);
    this.#armed = undefined;
    this.#listeners.clear();
    for (const arrival of this.#arrivals.splice(0)) arrival();
  }

  #compose(items: DeliveryItem[]): DeliveryBatch {
    const lines: string[] = [];
    if (this.#dropped > 0)
      lines.push("[pominięto " + String(this.#dropped) + " zdarzeń narzędzi w tle ponad limit kolejki; stan zadań podaje narzędzie Work, a pełne wyniki leżą w katalogu sesji]");
    this.#dropped = 0;
    const tools = items.filter((item) => item.event.type !== "operator").map((item) => item.text);
    if (tools.length > 0) lines.push(tools.join("\n\n"));
    if (this.#queue.length > 0) lines.push("[w kolejce pozostało " + String(this.#queue.length) + " zdarzeń; wejdą do rozmowy w następnym kroku]");
    const notification = wraps(lines);
    const operator = items.filter((item) => item.event.type === "operator").map((item) => item.text);
    const text = [notification, ...operator].filter((part) => part !== "").join("\n\n");
    return { items, notification, operator, text, remaining: this.#queue.length };
  }

  #trim(): void {
    for (const types of DROP_ORDER) {
      while (this.#queue.length > this.#limits.queueEvents) {
        const index = this.#queue.findIndex((item) => types.includes(item.event.type));
        if (index === -1) break;
        this.#queue.splice(index, 1);
        this.#dropped += 1;
      }
    }
  }

  #arm(): void {
    if (this.#armed !== undefined || this.#listeners.size === 0) return;
    this.#armed = this.#timers.set(() => {
      this.#armed = undefined;
      if (!this.wakeful) return;
      for (const listener of [...this.#listeners]) listener();
    }, this.#limits.wakeDelayMs);
  }
}

export { DEFAULT_LIMITS, DeliveryInbox, NOTIFICATION_CLOSE, NOTIFICATION_OPEN };
export type { DeliveryBatch, DeliveryItem, DeliveryLimits, DeliveryTimers };
