// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł magistrali zdarzeń.
import type { EnvelopedEvent, EventInput, EventFilter } from "./event.ts";
import type { AppendOnlyJournal } from "./journal.ts";
import type { VirtualClock } from "./clock.ts";
import type { Backpressure } from "./keys.ts";

type Handler = (event: EnvelopedEvent) => void | Promise<void>;

interface Subscription {
  readonly id: number;
  readonly filter: EventFilter;
  readonly handler: Handler;
  readonly queue: EnvelopedEvent[];
  readonly policy: Backpressure;
  readonly queueMax: number;
  draining: boolean;
  dropped: number;
}

interface BusStats {
  readonly published: number;
  readonly delivered: number;
  readonly dropped: number;
  readonly subscribers: number;
}

/**
 * Magistrala zdarzeń. Każde `publish` nadaje kolejny `seq` z dziennika, czas logiczny i ścienny z
 * zegara, zapisuje zdarzenie i rozdaje je subskrypcjom. Przy pełnej kolejce `drop-oldest` usuwa
 * najstarsze, `sample` odrzuca nowe, `block` dopisuje bez limitu.
 */
class EventBus {
  readonly #journal: AppendOnlyJournal;
  readonly #clock: VirtualClock;
  readonly #defaultPolicy: Backpressure;
  readonly #defaultQueueMax: number;
  readonly #subscriptions = new Map<number, Subscription>();
  #nextSubscriptionId = 1;
  #published = 0;
  #delivered = 0;
  #dropped = 0;

  constructor(journal: AppendOnlyJournal, clock: VirtualClock, policy: Backpressure, queueMax: number) {
    this.#journal = journal;
    this.#clock = clock;
    this.#defaultPolicy = policy;
    this.#defaultQueueMax = queueMax;
  }

  get journal(): AppendOnlyJournal {
    return this.#journal;
  }

  get clock(): VirtualClock {
    return this.#clock;
  }

  publish<P>(input: EventInput<P>): EnvelopedEvent<P> {
    const event: EnvelopedEvent<P> = {
      ...input,
      seq: this.#journal.lastSeq + 1,
      logicalTs: this.#clock.tick(),
      wallTs: this.#clock.now(),
    };
    this.#journal.append(event);
    this.#published++;
    for (const subscription of this.#subscriptions.values()) this.#enqueue(subscription, event);
    return event;
  }

  subscribe(filter: EventFilter, handler: Handler, options: { policy?: Backpressure; queueMax?: number } = {}): () => void {
    const id = this.#nextSubscriptionId++;
    this.#subscriptions.set(id, {
      id,
      filter,
      handler,
      queue: [],
      policy: options.policy ?? this.#defaultPolicy,
      queueMax: options.queueMax ?? this.#defaultQueueMax,
      draining: false,
      dropped: 0,
    });
    return () => {
      this.#subscriptions.delete(id);
    };
  }

  stats(): BusStats {
    return {
      published: this.#published,
      delivered: this.#delivered,
      dropped: this.#dropped,
      subscribers: this.#subscriptions.size,
    };
  }

  async idle(): Promise<void> {
    await this.#journal.flush();
    while ([...this.#subscriptions.values()].some((subscription) => subscription.draining || subscription.queue.length > 0)) {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
  }

  /**
   * Dokłada zdarzenie do kolejki subskrypcji zgodnie z filtrem i polityką przeciwciśnienia.
   */
  #enqueue(subscription: Subscription, event: EnvelopedEvent): void {
    if (!subscription.filter(event)) return;
    if (subscription.queue.length >= subscription.queueMax) {
      if (subscription.policy === "drop-oldest") {
        subscription.queue.shift();
        subscription.dropped++;
        this.#dropped++;
      } else if (subscription.policy === "sample") {
        subscription.dropped++;
        this.#dropped++;
        return;
      }
    }
    subscription.queue.push(event);
    void this.#drain(subscription);
  }

  async #drain(subscription: Subscription): Promise<void> {
    if (subscription.draining) return;
    subscription.draining = true;
    try {
      while (subscription.queue.length > 0) {
        const event = subscription.queue.shift() as EnvelopedEvent;
        await subscription.handler(event);
        this.#delivered++;
      }
    } finally {
      subscription.draining = false;
    }
  }
}

export { EventBus };
export type { Handler, BusStats };
